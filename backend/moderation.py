"""
Tikk 2 Automated Safety & Child Protection Moderation Engine (v7)

3-Layer Hybrid Architecture:
  1. Built-in 24/7 Rule Engine (FREE, instant, zero external keys required)
     - Screens Arabic (standard + dialects), English, Kurdish, Turkish text for:
       * Child safety / exploitation (CRITICAL -> immediate block)
       * Nudity / sexually explicit content (HIGH -> immediate block)
       * Severe violence / self-harm (HIGH -> block or flag)
       * Scams / phishing / spam (MEDIUM -> flag for review)
  2. Google Gemini Safety API Hook (Optional — activated when GEMINI_API_KEY is set)
  3. OpenAI Omni-Moderation API Hook (Optional — activated when OPENAI_API_KEY is set)
"""

import json
import re
import urllib.error
import urllib.request

from .config import GEMINI_API_KEY, OPENAI_API_KEY

PRIORITY_ORDER = {"critical": 0, "high": 1, "normal": 2}

REPORT_CATEGORIES = {
    "child_safety": ("critical", "خطر على الأطفال (أولوية قصوى)"),
    "nudity_sexual": ("high", "عري أو محتوى جنسي صريح"),
    "violence": ("high", "عنف أو تهديد أو إيذاء نفس"),
    "illegal_crime": ("critical", "محتوى غير قانوني أو جرائم أو مخدرات أو إرهاب"),
    "harassment": ("normal", "تحرش أو تنمر أو خطاب كراهية"),
    "illegal_crime": (
        "critical",
        re.compile(
            r"(buy\s*cocaine|sell\s*heroin|buy\s*meth|illegal\s*drugs|sell\s*weapons|buy\s*guns\s*illegally|"
            r"terrorist\s*attack|isis\s*video|murder\s*video|how\s*to\s*murder|"
            r"بيع\s*مخدرات|شراء\s*مخدرات|كوكايين|هيروين|كريستال\s*ميث|بيع\s*اسلحة|بيع\s*أسلحة|"
            r"داعش|تنظيم\s*ارهابي|تنظيم\s*إرهابي|جريمة\s*قتل|تهديد\s*بالقتل|فيديو\s*ارهابي)",
            re.IGNORECASE,
        ),
    ),
    "spam_scam": ("normal", "احتيال أو سبام أو روابط مشبوهة"),
    "impersonation": ("normal", "انتحال شخصية"),
    "other": ("normal", "مخالفة أخرى"),
}

# Built-in multilingual patterns (kept focused on unambiguous high-confidence terms)
_PATTERNS = {
    "child_safety": (
        "critical",
        re.compile(
            r"(csam|child\s*porn|cp\s*links?|underage\s*nude|sex\s*with\s*minor|child\s*exploitation|"
            r"استغلال\s*أطفال|استغلال\s*الاطفال|صور\s*قاصر|جنس\s*قاصر|اغتصاب\s*طفل|مقاطع\s*أطفال\s*مخلة)",
            re.IGNORECASE,
        ),
    ),
    "nudity_sexual": (
        "high",
        re.compile(
            r"(porn|xxx|hentai|nsfw\s*nude|onlyfans\s*leak|sex\s*video|naked\s*girl|full\s*nudity|"
            r"سكس|اباحي|إباحي|بورن|عري\s*كامل|مقاطع\s*مخلة|نيك|شرموطة|ممارسة\s*جنس|"
            r"pornograf|ciplak\s*video|çıplak\s*video|seks\s*video)",
            re.IGNORECASE,
        ),
    ),
    "violence": (
        "high",
        re.compile(
            r"(kill\s*yourself|suicide\s*method|how\s*to\s*make\s*a\s*bomb|beheading\s*video|"
            r"انتحار|كيف\s*تقتل|صنع\s*قنبلة|ذبح\s*مباشر)",
            re.IGNORECASE,
        ),
    ),
    "spam_scam": (
        "normal",
        re.compile(
            r"(free\s*crypto\s*giveaway|send\s*seed\s*phrase|double\s*your\s*bitcoin|whatsapp\s*hack\s*tool|"
            r"اربح\s*1000\s*دولار\s*فوراً|تهكير\s*حسابات|كلمة\s*سر\s*البنك)",
            re.IGNORECASE,
        ),
    ),
}


def classify_report_priority(category: str, reason: str = "") -> tuple[str, str]:
    cat = (category or "").strip().lower()
    if cat in REPORT_CATEGORIES:
        return cat, REPORT_CATEGORIES[cat][0]
    r_low = (reason or "").lower()
    if any(k in r_low for k in ("child", "minor", "csam", "طفل", "أطفال", "قاصر")):
        return "child_safety", "critical"
    if any(k in r_low for k in ("nud", "sex", "porn", "عري", "جنسي", "اباحي", "إباحي")):
        return "nudity_sexual", "high"
    if any(k in r_low for k in ("viol", "harm", "suic", "عنف", "قتل", "انتحار")):
        return "violence", "high"
    return "other", "normal"


def get_engine_status() -> dict:
    return {
        "builtin_filter": {"enabled": True, "mode": "active_24_7", "cost": "free"},
        "gemini_safety_api": {
            "enabled": bool(GEMINI_API_KEY),
            "env_var": "GEMINI_API_KEY",
            "status": "connected" if GEMINI_API_KEY else "key_not_set",
        },
        "openai_moderation_api": {
            "enabled": bool(OPENAI_API_KEY),
            "env_var": "OPENAI_API_KEY",
            "status": "connected" if OPENAI_API_KEY else "key_not_set",
        },
    }


def _check_openai(text: str) -> dict | None:
    if not OPENAI_API_KEY or not text.strip():
        return None
    try:
        req = urllib.request.Request(
            "https://api.openai.com/v1/moderations",
            data=json.dumps({"model": "omni-moderation-latest", "input": text[:4000]}).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {OPENAI_API_KEY}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        result = (data.get("results") or [{}])[0]
        if result.get("flagged"):
            cats = result.get("categories") or {}
            if cats.get("sexual/minors"):
                return {"action": "block", "category": "child_safety", "severity": "critical", "engine": "openai_omni", "reason": "Blocked by OpenAI CSAM filter"}
            if cats.get("sexual"):
                return {"action": "block", "category": "nudity_sexual", "severity": "high", "engine": "openai_omni", "reason": "Blocked by OpenAI sexual/nudity filter"}
            if cats.get("violence/graphic") or cats.get("self-harm/instructions"):
                return {"action": "block", "category": "violence", "severity": "high", "engine": "openai_omni", "reason": "Blocked by OpenAI violence/self-harm filter"}
            return {"action": "flag", "category": "other", "severity": "normal", "engine": "openai_omni", "reason": "Flagged by OpenAI Moderation API"}
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError):
        return None
    return None


def _check_gemini(text: str) -> dict | None:
    if not GEMINI_API_KEY or not text.strip():
        return None
    try:
        prompt = (
            "Classify if the following social-media text violates an all-ages family-safe policy "
            "(zero tolerance for CSAM/child exploitation, nudity/explicit sex, severe violence/self-harm, scams). "
            "Respond ONLY with JSON: {\"violation\": true/false, \"category\": \"none|child_safety|nudity_sexual|violence|spam_scam\", \"severity\": \"normal|high|critical\"}.\n\n"
            f"Text: {text[:2500]}"
        )
        url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={GEMINI_API_KEY}"
        req = urllib.request.Request(
            url,
            data=json.dumps({
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
            }).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        raw = data["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(raw)
        if parsed.get("violation"):
            cat = parsed.get("category") or "other"
            sev = parsed.get("severity") or ("critical" if cat == "child_safety" else "high")
            return {
                "action": "block" if sev in ("critical", "high") else "flag",
                "category": cat,
                "severity": sev,
                "engine": "gemini_safety",
                "reason": f"Detected by Gemini Safety API ({cat})",
            }
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, IndexError):
        return None
    return None


def screen_content(text: str) -> dict:
    """Screen text synchronously. Always runs built-in 24/7 filter first, then optional AI APIs."""
    content = (text or "").strip()
    if not content:
        return {"action": "allow", "category": "none", "severity": "normal", "engine": "builtin_filter", "reason": ""}

    # Layer 1: Built-in zero-cost automated filter (24/7)
    for cat, (sev, pat) in _PATTERNS.items():
        if pat.search(content):
            return {
                "action": "block" if sev in ("critical", "high") else "flag",
                "category": cat,
                "severity": sev,
                "engine": "builtin_filter",
                "reason": f"Auto-detected policy violation: {cat}",
            }

    # Layer 2: Optional OpenAI Omni-Moderation API
    oa = _check_openai(content)
    if oa:
        return oa

    # Layer 3: Optional Google Gemini Safety API
    gm = _check_gemini(content)
    if gm:
        return gm

    return {"action": "allow", "category": "none", "severity": "normal", "engine": "builtin_filter", "reason": ""}
