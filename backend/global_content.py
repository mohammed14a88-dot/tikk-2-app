import json
import threading
import urllib.parse
import urllib.error
import urllib.request

from .config import PEXELS_API_KEY, PIXABAY_API_KEY
from .db import db_tx, new_id, now_ts


LICENSED_STARTER_CATALOG = [
    {
        "title": "Urban Sunset Timelapse (Licensed Demo Metadata)",
        "caption": "غروب الشمس في المدينة — نموذج محتوى مرخّص تجريبي (اربط مفتاح Pexels أو Pixabay لجلب فيديوهات حية). #Tikk #City #Sunset",
        "hashtags": "#Tikk,#City,#Sunset,#Global",
        "music_title": "Original Ambient Pulse — Tikk Audio Library",
        "music_license": "Royalty-Free / Internal Starter",
        "country": "IQ",
        "language": "ar",
        "category": "travel",
        "source_name": "Tikk Starter Catalog (Configure Pexels/Pixabay API)",
        "source_url": "https://www.pexels.com/api/",
        "media_type": "video",
        "media_url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
        "thumbnail_url": "",
        "duration_sec": 5.0,
        "views_count": 18420,
    },
    {
        "title": "Creative Motion Study (CC0 Sample)",
        "caption": "Creative motion loop — test swipe, like, comments & share. Connect official Pexels/Pixabay keys for global feeds. #Creative #TikkGlobal",
        "hashtags": "#Creative,#TikkGlobal,#Art",
        "music_title": "Cyan Drift — Tikk Licensed Beat",
        "music_license": "CC0 / Licensed API Adapter",
        "country": "US",
        "language": "en",
        "category": "creative",
        "source_name": "MDN CC0 Public Video",
        "source_url": "https://developer.mozilla.org/",
        "media_type": "video",
        "media_url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/friday.mp4",
        "thumbnail_url": "",
        "duration_sec": 6.0,
        "views_count": 24150,
    },
    {
        "title": "Nature Discovery (Sorani Kurdish Sample)",
        "caption": "سروشت و جوانی — نموونەی تاقیکاری بۆ پەخشکردن و پەیوەندیکردن لە تکک. #کوردستان #Tikk #Nature",
        "hashtags": "#کوردستان,#Tikk,#Nature",
        "music_title": "Kurdish Acoustic Horizon — Licensed",
        "music_license": "CC0 / Starter Demo",
        "country": "IQ",
        "language": "ku",
        "category": "nature",
        "source_name": "Tikk Starter Catalog (Configure Pexels/Pixabay API)",
        "source_url": "https://pixabay.com/api/docs/",
        "media_type": "video",
        "media_url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
        "thumbnail_url": "",
        "duration_sec": 5.0,
        "views_count": 12900,
    },
    {
        "title": "Sports Energy Highlight (CC0 Sample)",
        "caption": "حماس الرياضة والحركة — عينة تجريبية في تكك 2 (Tikk 2). #رياضة #Tikk2 #Sports",
        "hashtags": "#رياضة,#Tikk2,#Sports",
        "music_title": "Stadium Beat — Licensed Starter",
        "music_license": "CC0 / Starter Demo",
        "country": "SA",
        "language": "ar",
        "category": "sports",
        "source_name": "Tikk 2 Starter Catalog (Configure Pexels/Pixabay API)",
        "source_url": "https://www.pexels.com/api/",
        "media_type": "video",
        "media_url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/friday.mp4",
        "thumbnail_url": "",
        "duration_sec": 6.0,
        "views_count": 31200,
    },
    {
        "title": "Global Music Pulse (CC0 Sample)",
        "caption": "Feel the rhythm on Tikk 2 — follow creators & send live gifts! #Music #Tikk2 #Global",
        "hashtags": "#Music,#Tikk2,#Global",
        "music_title": "Electric Horizon — Licensed Starter",
        "music_license": "CC0 / Starter Demo",
        "country": "AE",
        "language": "en",
        "category": "music",
        "source_name": "Tikk 2 Starter Catalog (Configure Pexels/Pixabay API)",
        "source_url": "https://pixabay.com/api/docs/",
        "media_type": "video",
        "media_url": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
        "thumbnail_url": "",
        "duration_sec": 5.0,
        "views_count": 42800,
    },
]


def ensure_starter_content():
    """Seeds clearly labeled licensed starter posts only if database has zero posts."""
    with db_tx() as conn:
        count = conn.execute("SELECT COUNT(*) AS c FROM posts").fetchone()["c"]
        if count > 0:
            _start_auto_sync_if_configured()
            return 0
        ts = now_ts()
        added = 0
        for idx, item in enumerate(LICENSED_STARTER_CATALOG):
            conn.execute(
                """
                INSERT INTO posts (
                    id, user_id, media_type, media_url, thumbnail_url, caption, hashtags,
                    music_title, music_license, privacy, country, language, category,
                    duration_sec, views_count, source_type, source_name, source_url, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'public', ?, ?, ?, ?, ?, 'licensed_api', ?, ?, 'active', ?)
                """,
                (
                    new_id("pst"),
                    "usr_admin",
                    item["media_type"],
                    item["media_url"],
                    item["thumbnail_url"],
                    item["caption"],
                    item["hashtags"],
                    item["music_title"],
                    item["music_license"],
                    item["country"],
                    item["language"],
                    item["category"],
                    item["duration_sec"],
                    item["views_count"],
                    item["source_name"],
                    item["source_url"],
                    ts - (idx * 600),
                ),
            )
            added += 1
        conn.execute(
            "INSERT INTO global_sync_logs (id, provider, status, items_added, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (
                new_id("syn"),
                "starter_cc0_catalog",
                "ok",
                added,
                "Seeded starter catalog clearly labeled as CC0/demo until Pexels or Pixabay API keys are configured.",
                ts,
            ),
        )
        _start_auto_sync_if_configured()
        return added


def _start_auto_sync_if_configured():
    """Automatically populates licensed videos on startup when API keys are set (ideal for ephemeral free hosting)."""
    if not (PIXABAY_API_KEY and PIXABAY_API_KEY.strip()):
        return

    def _worker():
        try:
            with db_tx() as conn:
                existing = conn.execute("SELECT COUNT(*) AS c FROM posts WHERE source_type = 'pixabay'").fetchone()["c"]
            if existing >= 5:
                return
            total = 0
            for topic, lang, country in [
                ("nature", "en", "US"),
                ("city", "en", "US"),
                ("cars", "en", "US"),
                ("travel", "en", "US"),
            ]:
                res = sync_from_pixabay(query=topic, per_page=10, language=lang, country=country)
                total += int(res.get("items_added") or 0)
            if total > 0:
                with db_tx() as conn:
                    conn.execute("DELETE FROM posts WHERE source_type = 'licensed_api'")
                print(f"[Tikk 2] Auto-synced {total} live Pixabay videos on startup.")
        except Exception as exc:
            print(f"[Tikk 2] Auto-sync warning: {exc}")

    threading.Thread(target=_worker, daemon=True).start()


def sync_from_pexels(query: str = "nature", per_page: int = 10, language: str = "en", country: str = "US") -> dict:
    if not PEXELS_API_KEY:
        return {
            "provider": "pexels",
            "status": "not_configured",
            "items_added": 0,
            "note": "Set PEXELS_API_KEY in .env to fetch live licensed videos from Pexels API.",
        }
    url = f"https://api.pexels.com/videos/search?query={urllib.parse.quote(query)}&per_page={min(max(per_page, 1), 20)}"
    req = urllib.request.Request(url, headers={"Authorization": PEXELS_API_KEY, "User-Agent": "TikkApp/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        added = 0
        ts = now_ts()
        with db_tx() as conn:
            for video in data.get("videos", []):
                files = [f for f in video.get("video_files", []) if f.get("file_type") == "video/mp4"]
                if not files:
                    continue
                files.sort(key=lambda f: f.get("width") or 0)
                chosen = files[min(1, len(files) - 1)]
                source_url = video.get("url", "")
                exists = conn.execute("SELECT id FROM posts WHERE source_url = ?", (source_url,)).fetchone()
                if exists:
                    continue
                author = (video.get("user") or {}).get("name", "Pexels Creator")
                conn.execute(
                    """
                    INSERT INTO posts (
                        id, user_id, media_type, media_url, thumbnail_url, caption, hashtags,
                        music_title, music_license, privacy, country, language, category,
                        duration_sec, views_count, source_type, source_name, source_url, status, created_at
                    ) VALUES (?, 'usr_admin', 'video', ?, ?, ?, ?, 'Licensed Source Audio', 'Pexels License', 'public', ?, ?, ?, ?, 0, 'pexels', ?, ?, 'active', ?)
                    """,
                    (
                        new_id("pst"),
                        chosen["link"],
                        video.get("image", ""),
                        f"{query.title()} by {author} (Pexels Licensed)",
                        f"#{query.replace(' ', '')},#TikkGlobal,#Licensed",
                        country,
                        language,
                        query.lower(),
                        float(video.get("duration") or 0),
                        f"Pexels / {author}",
                        source_url,
                        ts,
                    ),
                )
                added += 1
            conn.execute(
                "INSERT INTO global_sync_logs (id, provider, status, items_added, note, created_at) VALUES (?, 'pexels', 'ok', ?, ?, ?)",
                (new_id("syn"), added, f"Query={query}", ts),
            )
        return {"provider": "pexels", "status": "ok", "items_added": added}
    except Exception as exc:
        return {"provider": "pexels", "status": "error", "items_added": 0, "note": str(exc)}


def sync_from_pixabay(query: str = "city", per_page: int = 10, language: str = "en", country: str = "US") -> dict:
    if not PIXABAY_API_KEY:
        return {
            "provider": "pixabay",
            "status": "not_configured",
            "items_added": 0,
            "note": "Set PIXABAY_API_KEY in .env to fetch live licensed videos from Pixabay API.",
        }
    params = urllib.parse.urlencode(
        {"key": PIXABAY_API_KEY.strip(), "q": query, "per_page": min(max(per_page, 3), 20), "lang": language}
    )
    url = f"https://pixabay.com/api/videos/?{params}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        added = 0
        ts = now_ts()
        with db_tx() as conn:
            for hit in data.get("hits", []):
                videos = hit.get("videos", {})
                chosen = videos.get("small") or videos.get("tiny") or videos.get("medium") or videos.get("large")
                if not chosen or not str(chosen.get("url") or "").startswith("https://"):
                    continue
                source_url = hit.get("pageURL", "")
                exists = conn.execute("SELECT id FROM posts WHERE source_url = ?", (source_url,)).fetchone()
                if exists:
                    continue
                tags = ",".join(f"#{t.strip().replace(' ', '')}" for t in (hit.get("tags") or "").split(",")[:5] if t.strip())
                conn.execute(
                    """
                    INSERT INTO posts (
                        id, user_id, media_type, media_url, thumbnail_url, caption, hashtags,
                        music_title, music_license, privacy, country, language, category,
                        duration_sec, views_count, source_type, source_name, source_url, status, created_at
                    ) VALUES (?, 'usr_admin', 'video', ?, ?, ?, ?, 'Licensed Source Audio', 'Pixabay Content License', 'public', ?, ?, ?, ?, ?, 'pixabay', ?, ?, 'active', ?)
                    """,
                    (
                        new_id("pst"),
                        chosen["url"],
                        hit.get("userImageURL", ""),
                        f"{hit.get('tags', query)} — {hit.get('user', 'Pixabay Creator')}",
                        tags or f"#{query},#TikkGlobal",
                        country,
                        language,
                        query.lower(),
                        float(hit.get("duration") or 0),
                        int(hit.get("views") or 0),
                        f"Pixabay / {hit.get('user', 'Creator')}",
                        source_url,
                        ts,
                    ),
                )
                added += 1
            conn.execute(
                "INSERT INTO global_sync_logs (id, provider, status, items_added, note, created_at) VALUES (?, 'pixabay', 'ok', ?, ?, ?)",
                (new_id("syn"), added, f"Query={query}", ts),
            )
        return {"provider": "pixabay", "status": "ok", "items_added": added}
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", errors="ignore")[:180]
        except Exception:
            pass
        return {"provider": "pixabay", "status": "error", "items_added": 0, "note": f"HTTP {exc.code}: {detail or exc.reason}"}
    except Exception as exc:
        return {"provider": "pixabay", "status": "error", "items_added": 0, "note": str(exc)}
