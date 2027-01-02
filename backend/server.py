import base64
import json
import mimetypes
import queue
import re
import secrets
import threading
import hashlib
import hmac
import time
import urllib.request
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from .auth import create_token, hash_password, verify_google_credential, verify_oauth_placeholder_note, verify_password, verify_token
from .config import ALLOWED_MEDIA_EXTS, BASE_DIR, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, HOST, MAX_UPLOAD_BYTES, PORT, PUBLIC_BASE_URL, SECRET_KEY, UPLOADS_DIR
from .db import db_tx, ensure_wallets_and_gifts, init_db, new_id, now_ts
from .global_content import ensure_starter_content, sync_from_pexels, sync_from_pixabay
from .moderation import PRIORITY_ORDER, REPORT_CATEGORIES, classify_report_priority, get_engine_status, screen_content


def _log_mod(conn, actor_id: str, actor_role: str, engine: str, action: str, target_type: str = "", target_id: str = "", category: str = "other", severity: str = "normal", details: str = ""):
    conn.execute(
        """
        INSERT INTO moderation_logs (id, actor_id, actor_role, engine, action, target_type, target_id, category, severity, details, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (new_id("mlog"), actor_id, actor_role, engine, action, target_type, target_id, category, severity, details[:500], now_ts()),
    )

FRONTEND_DIR = BASE_DIR / "frontend"
ADMIN_DIR = BASE_DIR / "admin"

# Real-time in-memory brokers for SSE live rooms & WebRTC signaling
_sse_lock = threading.Lock()
_room_subscribers: Dict[str, List[queue.Queue]] = {}
_room_signals: Dict[str, List[dict]] = {}

USERNAME_RE = re.compile(r"^[a-zA-Z0-9._]{3,24}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

def _sign_oauth_state(source: str = "web") -> str:
    ts = str(int(time.time()))
    nonce = secrets.token_urlsafe(12)
    payload = f"{source}:{ts}:{nonce}"
    sig = hmac.new(SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    return f"{payload}:{sig}"


def _verify_oauth_state(state: str, max_age: int = 900) -> Optional[str]:
    try:
        parts = state.split(":")
        if len(parts) != 4:
            return None
        source, ts_s, nonce, sig = parts
        payload = f"{source}:{ts_s}:{nonce}"
        expected = hmac.new(SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()[:24]
        if not hmac.compare_digest(sig, expected):
            return None
        if abs(int(time.time()) - int(ts_s)) > max_age:
            return None
        return source
    except Exception:
        return None


def _google_redirect_uri(handler) -> str:
    if PUBLIC_BASE_URL:
        return f"{PUBLIC_BASE_URL}/api/auth/google/callback"
    host = handler.headers.get("X-Forwarded-Host") or handler.headers.get("Host") or "tikk-2-app.onrender.com"
    proto = handler.headers.get("X-Forwarded-Proto") or ("http" if host.startswith(("localhost", "127.")) else "https")
    return f"{proto}://{host}/api/auth/google/callback"


def _broadcast_room(room_id: str, event_type: str, payload: dict):
    msg = {"type": event_type, "data": payload, "ts": now_ts()}
    with _sse_lock:
        subs = list(_room_subscribers.get(room_id, []))
    for q in subs:
        try:
            q.put_nowait(msg)
        except queue.Full:
            pass


def _is_mutual_follow(conn, user_a: str, user_b: str) -> bool:
    if not user_a or not user_b:
        return False
    a = conn.execute("SELECT 1 FROM follows WHERE follower_id=? AND following_id=?", (user_a, user_b)).fetchone()
    b = conn.execute("SELECT 1 FROM follows WHERE follower_id=? AND following_id=?", (user_b, user_a)).fetchone()
    return bool(a and b)


def _is_blocked(conn, user_a: Optional[str], user_b: Optional[str]) -> bool:
    if not user_a or not user_b:
        return False
    row = conn.execute(
        "SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)",
        (user_a, user_b, user_b, user_a),
    ).fetchone()
    return bool(row)


def _create_notification(conn, user_id: str, actor_id: str, n_type: str, message: str, entity_type: str = "", entity_id: str = ""):
    if user_id == actor_id:
        return
    conn.execute(
        """
        INSERT INTO notifications (id, user_id, actor_id, type, entity_type, entity_id, message, is_read, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
        """,
        (new_id("ntf"), user_id, actor_id, n_type, entity_type, entity_id, message, now_ts()),
    )


def _serialize_user(conn, row, viewer_id: Optional[str] = None) -> dict:
    uid = row["id"]
    followers = conn.execute("SELECT COUNT(*) AS c FROM follows WHERE following_id=?", (uid,)).fetchone()["c"]
    following = conn.execute("SELECT COUNT(*) AS c FROM follows WHERE follower_id=?", (uid,)).fetchone()["c"]
    posts_count = conn.execute("SELECT COUNT(*) AS c FROM posts WHERE user_id=? AND status='active'", (uid,)).fetchone()["c"]
    likes_received = conn.execute(
        "SELECT COUNT(*) AS c FROM likes l JOIN posts p ON p.id = l.post_id WHERE p.user_id=? AND p.status='active'",
        (uid,),
    ).fetchone()["c"]
    is_following = False
    is_blocked = False
    if viewer_id and viewer_id != uid:
        is_following = bool(
            conn.execute("SELECT 1 FROM follows WHERE follower_id=? AND following_id=?", (viewer_id, uid)).fetchone()
        )
        is_blocked = bool(
            conn.execute("SELECT 1 FROM blocks WHERE blocker_id=? AND blocked_id=?", (viewer_id, uid)).fetchone()
        )
    return {
        "id": uid,
        "username": row["username"],
        "display_name": row["display_name"],
        "bio": row["bio"] or "",
        "avatar_url": row["avatar_url"] or "",
        "country": row["country"],
        "language": row["language"],
        "is_private": bool(row["is_private"]),
        "likes_private": bool(row["likes_private"]) if "likes_private" in row.keys() else False,
        "likes_received_count": likes_received,
        "allow_friends_only_default": bool(row["allow_friends_only_default"]),
        "auth_provider": row["auth_provider"],
        "role": row["role"],
        "is_verified": bool(row["is_verified"]),
        "is_banned": bool(row["is_banned"]),
        "followers_count": followers,
        "following_count": following,
        "posts_count": posts_count,
        "is_following": is_following,
        "is_blocked": is_blocked,
        "created_at": row["created_at"],
    }


def _serialize_post(conn, row, viewer_id: Optional[str] = None) -> dict:
    pid = row["id"]
    likes_count = conn.execute("SELECT COUNT(*) AS c FROM likes WHERE post_id=?", (pid,)).fetchone()["c"]
    comments_count = conn.execute("SELECT COUNT(*) AS c FROM comments WHERE post_id=?", (pid,)).fetchone()["c"]
    reposts_count = conn.execute("SELECT COUNT(*) AS c FROM reposts WHERE post_id=?", (pid,)).fetchone()["c"]
    liked = False
    bookmarked = False
    reposted = False
    is_following_author = False
    if viewer_id:
        liked = bool(conn.execute("SELECT 1 FROM likes WHERE user_id=? AND post_id=?", (viewer_id, pid)).fetchone())
        bookmarked = bool(conn.execute("SELECT 1 FROM bookmarks WHERE user_id=? AND post_id=?", (viewer_id, pid)).fetchone())
        reposted = bool(conn.execute("SELECT 1 FROM reposts WHERE user_id=? AND post_id=?", (viewer_id, pid)).fetchone())
        if viewer_id != row["user_id"]:
            is_following_author = bool(
                conn.execute("SELECT 1 FROM follows WHERE follower_id=? AND following_id=?", (viewer_id, row["user_id"])).fetchone()
            )
    return {
        "id": pid,
        "user_id": row["user_id"],
        "author": {
            "id": row["user_id"],
            "username": row["author_username"],
            "display_name": row["author_display_name"],
            "avatar_url": row["author_avatar_url"] or "",
            "is_verified": bool(row["author_is_verified"]),
            "is_private": bool(row["author_is_private"]),
            "is_following": is_following_author,
        },
        "media_type": row["media_type"],
        "media_url": row["media_url"],
        "thumbnail_url": row["thumbnail_url"] or "",
        "caption": row["caption"] or "",
        "hashtags": [h for h in (row["hashtags"] or "").split(",") if h],
        "music_title": row["music_title"] or "",
        "music_license": row["music_license"] or "",
        "privacy": row["privacy"],
        "country": row["country"],
        "language": row["language"],
        "category": row["category"],
        "duration_sec": row["duration_sec"],
        "views_count": row["views_count"],
        "likes_count": likes_count,
        "comments_count": comments_count,
        "liked": liked,
        "bookmarked": bookmarked,
        "reposted": reposted,
        "reposts_count": reposts_count,
        "source_type": row["source_type"],
        "source_name": row["source_name"],
        "source_url": row["source_url"],
        "status": row["status"],
        "created_at": row["created_at"],
    }


class TikkHandler(BaseHTTPRequestHandler):
    server_version = "Tikk2Server/2.0"

    def log_message(self, format, *args):
        # Quiet clean logging
        pass

    def _set_security_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _send_json(self, data: dict, status: int = 200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._set_security_headers()
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        if length > MAX_UPLOAD_BYTES * 2:
            raise ValueError("Payload too large")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _current_user(self) -> Optional[dict]:
        auth_header = self.headers.get("Authorization", "")
        token = ""
        if auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()
        if not token:
            parsed = urllib.parse.urlparse(self.path)
            qs = urllib.parse.parse_qs(parsed.query)
            token = (qs.get("token") or [""])[0]
        if not token:
            return None
        payload = verify_token(token)
        if not payload:
            return None
        with db_tx() as conn:
            user = conn.execute("SELECT * FROM users WHERE id=? AND is_banned=0", (payload["sub"],)).fetchone()
            if not user:
                return None
            return dict(user)

    def _require_auth(self) -> Optional[dict]:
        user = self._current_user()
        if not user:
            self._send_json({"error": "Authentication required", "code": "UNAUTHORIZED"}, 401)
            return None
        return user

    def _require_admin(self) -> Optional[dict]:
        user = self._require_auth()
        if not user:
            return None
        if user.get("role") not in ("owner", "admin"):
            self._send_json({"error": "Owner/Admin privileges required", "code": "FORBIDDEN"}, 403)
            return None
        return user

    def _require_moderator(self) -> Optional[dict]:
        user = self._require_auth()
        if not user:
            return None
        if user.get("role") not in ("owner", "admin", "moderator"):
            self._send_json({"error": "Moderator privileges required", "code": "FORBIDDEN"}, 403)
            return None
        return user

    def _serve_file(self, file_path: Path):
        if not file_path.exists() or not file_path.is_file():
            self._send_json({"error": "Not found"}, 404)
            return
        mime, _ = mimetypes.guess_type(str(file_path))
        if file_path.suffix.lower() in (".mp4", ".m4v"):
            mime = "video/mp4"
        elif file_path.suffix.lower() == ".webm":
            mime = "video/webm"
        elif file_path.suffix.lower() == ".mov":
            mime = "video/quicktime"
        elif not mime:
            mime = "application/octet-stream"

        total = file_path.stat().st_size
        range_hdr = self.headers.get("Range", "")
        start, end, status = 0, max(0, total - 1), 200
        if range_hdr.startswith("bytes=") and total:
            try:
                spec = range_hdr[6:].split(",", 1)[0].strip()
                first, last = spec.split("-", 1)
                if not first:
                    suffix_length = int(last)
                    if suffix_length <= 0:
                        raise ValueError("Invalid suffix range")
                    start = max(0, total - suffix_length)
                else:
                    start = int(first)
                end = int(last) if last else total - 1
                if start < 0 or start >= total or end < start:
                    raise ValueError("Range outside file")
                end = min(end, total - 1)
                status = 206
            except (TypeError, ValueError):
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{total}")
                self.send_header("Accept-Ranges", "bytes")
                self._set_security_headers()
                self.end_headers()
                return

        ctype = f"{mime}; charset=utf-8" if mime.startswith("text/") or mime == "application/javascript" else mime
        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
        self._set_security_headers()
        self.end_headers()

        try:
            with file_path.open("rb") as media_file:
                media_file.seek(start)
                remaining = length
                while remaining:
                    chunk = media_file.read(min(64 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            # The client may stop buffering when the user swipes to another video.
            return

    def do_OPTIONS(self):
        self.send_response(204)
        self._set_security_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        # Health & API Config
        if path == "/api/health":
            return self._send_json(
                {
                    "status": "ok",
                    "service": "tikk-backend",
                    "oauth": {
                        "google": verify_oauth_placeholder_note("google"),
                        "facebook": verify_oauth_placeholder_note("facebook"),
                    },
                }
            )

        if path == "/api/config/languages":
            return self._send_json(
                {
                    "supported": [
                        {"code": "ar", "name": "العربية", "dir": "rtl"},
                        {"code": "en", "name": "English", "dir": "ltr"},
                        {"code": "ku", "name": "کوردی (سۆرانی)", "dir": "rtl"},
                    ],
                    "extensible": True,
                }
            )


        # Server-side Google OAuth 2.0 Start (works on Web & Android Chrome Custom Tab)
        if path == "/api/auth/google/start":
            if not GOOGLE_CLIENT_ID or not GOOGLE_CLIENT_SECRET:
                self.send_response(302)
                self.send_header("Location", "/?oauth_error=not_configured")
                self.end_headers()
                return
            source = (qs.get("source", ["web"])[0] or "web").strip().lower()
            if source not in ("web", "apk"):
                source = "web"
            state = _sign_oauth_state(source)
            params = urllib.parse.urlencode(
                {
                    "client_id": GOOGLE_CLIENT_ID,
                    "redirect_uri": _google_redirect_uri(self),
                    "response_type": "code",
                    "scope": "openid email profile",
                    "access_type": "online",
                    "prompt": "select_account",
                    "state": state,
                }
            )
            self.send_response(302)
            self.send_header("Location", f"https://accounts.google.com/o/oauth2/v2/auth?{params}")
            self.end_headers()
            return

        # Server-side Google OAuth 2.0 Callback
        if path == "/api/auth/google/callback":
            err = (qs.get("error", [""])[0] or "").strip()
            code = (qs.get("code", [""])[0] or "").strip()
            state_raw = (qs.get("state", [""])[0] or "").strip()
            if err or not code:
                self.send_response(302)
                self.send_header("Location", f"/?oauth_error={urllib.parse.quote(err or 'cancelled')}")
                self.end_headers()
                return
            source = _verify_oauth_state(state_raw)
            if not source:
                self.send_response(302)
                self.send_header("Location", "/?oauth_error=invalid_state")
                self.end_headers()
                return
            if not GOOGLE_CLIENT_ID or not GOOGLE_CLIENT_SECRET:
                self.send_response(302)
                self.send_header("Location", "/?oauth_error=not_configured")
                self.end_headers()
                return
            try:
                token_data = urllib.parse.urlencode(
                    {
                        "code": code,
                        "client_id": GOOGLE_CLIENT_ID,
                        "client_secret": GOOGLE_CLIENT_SECRET,
                        "redirect_uri": _google_redirect_uri(self),
                        "grant_type": "authorization_code",
                    }
                ).encode("utf-8")
                tok_req = urllib.request.Request(
                    "https://oauth2.googleapis.com/token",
                    data=token_data,
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                    method="POST",
                )
                with urllib.request.urlopen(tok_req, timeout=15) as resp:
                    tok_json = json.loads(resp.read().decode("utf-8"))
                access_token = tok_json.get("access_token") or ""
                if not access_token:
                    raise ValueError("Missing access_token")

                ui_req = urllib.request.Request(
                    "https://openidconnect.googleapis.com/v1/userinfo",
                    headers={"Authorization": f"Bearer {access_token}"},
                )
                with urllib.request.urlopen(ui_req, timeout=15) as resp:
                    info = json.loads(resp.read().decode("utf-8"))
                email = (info.get("email") or "").strip().lower()
                if not email or not EMAIL_RE.match(email):
                    raise ValueError("Invalid Google email")
                display_name = (info.get("name") or email.split("@", 1)[0]).strip()[:40]
                avatar_url = (info.get("picture") or "")[:1000]
                base_username = re.sub(r"[^a-zA-Z0-9._]", "_", email.split("@", 1)[0]).strip("._")[:20] or "google_user"

                with db_tx() as conn:
                    row = conn.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
                    if row and row["is_banned"]:
                        self.send_response(302)
                        self.send_header("Location", "/?oauth_error=account_banned")
                        self.end_headers()
                        return
                    if not row:
                        username = base_username
                        suffix = 1
                        while conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
                            username = f"{base_username[:19]}{suffix}"
                            suffix += 1
                        uid, ts = new_id("usr"), now_ts()
                        conn.execute(
                            """INSERT INTO users
                            (id, username, email, password_hash, display_name, avatar_url, auth_provider, country, language, created_at, updated_at)
                            VALUES (?, ?, ?, ?, ?, ?, 'google', 'IQ', 'ar', ?, ?)""",
                            (uid, username, email, hash_password(secrets.token_urlsafe(32)), display_name, avatar_url, ts, ts),
                        )
                        row = conn.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
                    app_token = create_token(row["id"], row["username"], row["role"])

                if source == "apk":
                    tok_q = urllib.parse.quote(app_token)
                    deep_link = f"tikk2://oauth?token={tok_q}"
                    intent_link = f"intent://oauth?token={tok_q}#Intent;scheme=tikk2;package=app.tikk.social;end"
                    html_body = (
                        "<!doctype html><html dir='rtl' lang='ar'><head><meta charset='utf-8'>"
                        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                        "<title>تم تسجيل الدخول - تكك 2</title>"
                        "<style>body{background:#0b0c10;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:24px}"
                        ".box{max-width:340px}.btn{display:inline-block;margin-top:20px;padding:14px 26px;background:#fe2c55;color:#fff;text-decoration:none;border-radius:999px;font-weight:700;font-size:16px}</style>"
                        f"<script>setTimeout(function(){{window.location.replace('{intent_link}');}},120);"
                        f"setTimeout(function(){{window.location.replace('{deep_link}');}},650);</script>"
                        "</head><body><div class='box'><h2>تم تسجيل الدخول بنجاح ✅</h2>"
                        "<p>جارٍ إعادتك إلى تطبيق تكك 2...</p>"
                        f"<a class='btn' href='{deep_link}'>العودة إلى تطبيق تكك 2</a></div></body></html>"
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(html_body)))
                    self.end_headers()
                    self.wfile.write(html_body)
                    return

                self.send_response(302)
                self.send_header("Location", f"/?oauth_token={urllib.parse.quote(app_token)}#profile")
                self.end_headers()
                return
            except Exception as exc:
                msg = urllib.parse.quote(str(exc)[:80])
                self.send_response(302)
                self.send_header("Location", f"/?oauth_error=google_exchange_failed&detail={msg}")
                self.end_headers()
                return

        if path == "/api/me/blocks":
            user = self._require_auth()
            if not user:
                return
            with db_tx() as conn:
                rows = conn.execute(
                    """SELECT u.id, u.username, u.display_name, u.avatar_url, b.created_at
                       FROM blocks b JOIN users u ON u.id = b.blocked_id
                       WHERE b.blocker_id=? ORDER BY b.created_at DESC""",
                    (user["id"],),
                ).fetchall()
            return self._send_json({"items": [dict(r) for r in rows]})

        if path == "/api/config/auth":
            return self._send_json({"google_client_id": GOOGLE_CLIENT_ID})

        # Current user profile
        if path == "/api/auth/me":
            user = self._require_auth()
            if not user:
                return
            with db_tx() as conn:
                row = conn.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
                return self._send_json({"user": _serialize_user(conn, row, user["id"])})

        # Help Center: ticket history and admin queue
        if path == "/api/support/tickets/me":
            user = self._require_auth()
            if not user:
                return
            with db_tx() as conn:
                rows = conn.execute("SELECT id, category, subject, message, status, created_at, updated_at FROM support_tickets WHERE user_id=? ORDER BY created_at DESC LIMIT 50", (user["id"],)).fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})
        if path == "/api/admin/support/tickets":
            admin = self._require_admin()
            if not admin:
                return
            with db_tx() as conn:
                rows = conn.execute("""SELECT t.id,t.category,t.subject,t.message,t.status,t.created_at,u.username,u.email,u.display_name
                    FROM support_tickets t JOIN users u ON u.id=t.user_id
                    ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,t.created_at DESC LIMIT 200""").fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})
        # Feed & Explore
        if path == "/api/feed":
            viewer = self._current_user()
            viewer_id = viewer["id"] if viewer else None
            tab = (qs.get("tab") or ["foryou"])[0]
            country = (qs.get("country") or [""])[0].strip()
            language = (qs.get("language") or [""])[0].strip()
            category = (qs.get("category") or [""])[0].strip()
            sort = (qs.get("sort") or ["latest"])[0]
            q = (qs.get("q") or [""])[0].strip()
            limit = min(max(int((qs.get("limit") or ["20"])[0]), 1), 50)

            sql = """
                SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
                       u.avatar_url AS author_avatar_url, u.is_verified AS author_is_verified,
                       u.is_private AS author_is_private
                FROM posts p
                JOIN users u ON u.id = p.user_id
                WHERE p.status = 'active' AND u.is_banned = 0
            """
            params: list = []
            if tab == "following" and viewer_id:
                sql += " AND (p.user_id = ? OR p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?))"
                params.extend([viewer_id, viewer_id])
            if country:
                sql += " AND UPPER(p.country) = UPPER(?)"
                params.append(country)
            if language:
                sql += " AND LOWER(p.language) = LOWER(?)"
                params.append(language)
            if category and category != "all":
                sql += " AND LOWER(p.category) = LOWER(?)"
                params.append(category)
            if q:
                sql += " AND (p.caption LIKE ? OR p.hashtags LIKE ? OR u.username LIKE ? OR u.display_name LIKE ?)"
                like_q = f"%{q}%"
                params.extend([like_q, like_q, like_q, like_q])
            if sort == "views":
                sql += " ORDER BY p.views_count DESC, p.created_at DESC"
            else:
                sql += " ORDER BY p.created_at DESC"
            sql += " LIMIT ?"
            params.append(limit * 2)

            with db_tx() as conn:
                rows = conn.execute(sql, params).fetchall()
                items = []
                for r in rows:
                    author_id = r["user_id"]
                    if viewer_id and author_id != viewer_id and _is_blocked(conn, viewer_id, author_id):
                        continue
                    # Enforce privacy & private account rules
                    if r["privacy"] == "private" and viewer_id != author_id:
                        continue
                    if r["privacy"] == "friends" and viewer_id != author_id:
                        if not viewer_id or not _is_mutual_follow(conn, viewer_id, author_id):
                            continue
                    if r["author_is_private"] and viewer_id != author_id:
                        is_follower = bool(
                            viewer_id
                            and conn.execute(
                                "SELECT 1 FROM follows WHERE follower_id=? AND following_id=?", (viewer_id, author_id)
                            ).fetchone()
                        )
                        if not is_follower:
                            continue
                    items.append(_serialize_post(conn, r, viewer_id))
                    if len(items) >= limit:
                        break
                return self._send_json({"items": items, "count": len(items)})

        # Post Comments (root comments + threaded replies + viewer interaction state)
        m = re.match(r"^/api/posts/([^/]+)/comments$", path)
        if m:
            post_id = m.group(1)
            viewer = self._current_user()
            viewer_id = viewer["id"] if viewer else ""
            with db_tx() as conn:
                rows = conn.execute(
                    """
                    SELECT c.*, u.username, u.display_name, u.avatar_url, u.is_verified,
                           ru.username AS reply_to_username, ru.display_name AS reply_to_display_name,
                           (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id=c.id) AS likes_count,
                           (SELECT COUNT(*) FROM comments rc WHERE rc.parent_id=c.id) AS replies_count,
                           EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id=c.id AND cl.user_id=?) AS liked,
                           EXISTS(SELECT 1 FROM saved_comments sc WHERE sc.comment_id=c.id AND sc.user_id=?) AS saved,
                           EXISTS(SELECT 1 FROM comment_reposts cr WHERE cr.comment_id=c.id AND cr.user_id=?) AS reposted
                    FROM comments c
                    JOIN users u ON u.id = c.user_id
                    LEFT JOIN comments target ON target.id=c.reply_to_comment_id
                    LEFT JOIN users ru ON ru.id=target.user_id
                    WHERE c.post_id = ?
                    ORDER BY c.created_at DESC LIMIT 200
                    """,
                    (viewer_id, viewer_id, viewer_id, post_id),
                ).fetchall()
                comments_count = conn.execute(
                    "SELECT COUNT(*) AS c FROM comments WHERE post_id = ?", (post_id,)
                ).fetchone()["c"]
                return self._send_json({
                    "items": [{
                        "id": r["id"], "post_id": r["post_id"], "user_id": r["user_id"],
                        "username": r["username"], "display_name": r["display_name"],
                        "avatar_url": r["avatar_url"] or "", "is_verified": bool(r["is_verified"]),
                        "content": r["content"], "created_at": r["created_at"],
                        "parent_id": r["parent_id"], "reply_to_comment_id": r["reply_to_comment_id"],
                        "reply_to_username": r["reply_to_username"] or "",
                        "reply_to_display_name": r["reply_to_display_name"] or "",
                        "likes_count": int(r["likes_count"] or 0), "replies_count": int(r["replies_count"] or 0),
                        "liked": bool(r["liked"]), "saved": bool(r["saved"]), "reposted": bool(r["reposted"]),
                    } for r in rows],
                    "comments_count": comments_count,
                })

        # Logged-in user's 5 TikTok profile collection tabs
        if path == "/api/me/collection":
            user = self._require_auth()
            if not user:
                return
            tab = ((qs.get("tab") or ["posts"])[0] or "posts").strip().lower()
            uid = user["id"]
            with db_tx() as conn:
                base_sel = """
                    SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
                           u.avatar_url AS author_avatar_url, u.is_verified AS author_is_verified,
                           u.is_private AS author_is_private
                    FROM posts p JOIN users u ON u.id = p.user_id
                """
                if tab == "private":
                    rows = conn.execute(
                        base_sel + " WHERE p.user_id = ? AND p.status = 'active' AND p.privacy = 'private' ORDER BY p.created_at DESC LIMIT 90",
                        (uid,),
                    ).fetchall()
                elif tab == "reposts":
                    rows = conn.execute(
                        base_sel + " JOIN reposts r ON r.post_id = p.id WHERE r.user_id = ? AND p.status = 'active' ORDER BY r.created_at DESC LIMIT 90",
                        (uid,),
                    ).fetchall()
                elif tab == "saved":
                    rows = conn.execute(
                        base_sel + " JOIN bookmarks b ON b.post_id = p.id WHERE b.user_id = ? AND p.status = 'active' ORDER BY b.created_at DESC LIMIT 90",
                        (uid,),
                    ).fetchall()
                elif tab == "likes":
                    rows = conn.execute(
                        base_sel + " JOIN likes l ON l.post_id = p.id WHERE l.user_id = ? AND p.status = 'active' ORDER BY l.created_at DESC LIMIT 90",
                        (uid,),
                    ).fetchall()
                else:
                    tab = "posts"
                    rows = conn.execute(
                        base_sel + " WHERE p.user_id = ? AND p.status = 'active' AND p.privacy != 'private' ORDER BY p.created_at DESC LIMIT 90",
                        (uid,),
                    ).fetchall()
                return self._send_json({"tab": tab, "items": [_serialize_post(conn, r, uid) for r in rows]})

        # User profile by username
        m = re.match(r"^/api/users/([^/]+)$", path)
        if m:
            username = urllib.parse.unquote(m.group(1))
            viewer = self._current_user()
            viewer_id = viewer["id"] if viewer else None
            with db_tx() as conn:
                row = conn.execute("SELECT * FROM users WHERE username = ? OR id = ?", (username, username)).fetchone()
                if not row:
                    return self._send_json({"error": "User not found"}, 404)
                if viewer_id and _is_blocked(conn, viewer_id, row["id"]) and viewer_id != row["id"]:
                    return self._send_json({"error": "Profile unavailable"}, 403)
                profile = _serialize_user(conn, row, viewer_id)
                posts_rows = conn.execute(
                    """
                    SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
                           u.avatar_url AS author_avatar_url, u.is_verified AS author_is_verified,
                           u.is_private AS author_is_private
                    FROM posts p JOIN users u ON u.id = p.user_id
                    WHERE p.user_id = ? AND p.status = 'active'
                    ORDER BY p.created_at DESC LIMIT 60
                    """,
                    (row["id"],),
                ).fetchall()
                posts = []
                for p in posts_rows:
                    if viewer_id != row["id"]:
                        if p["privacy"] == "private":
                            continue
                        if p["privacy"] == "friends" and (not viewer_id or not _is_mutual_follow(conn, viewer_id, row["id"])):
                            continue
                        if row["is_private"] and not profile["is_following"]:
                            continue
                    posts.append(_serialize_post(conn, p, viewer_id))
                return self._send_json({"user": profile, "posts": posts})

        # Search Users
        if path == "/api/search/users":
            q = (qs.get("q") or [""])[0].strip()
            viewer = self._current_user()
            viewer_id = viewer["id"] if viewer else None
            with db_tx() as conn:
                if q:
                    rows = conn.execute(
                        "SELECT * FROM users WHERE is_banned=0 AND (username LIKE ? OR display_name LIKE ?) LIMIT 30",
                        (f"%{q}%", f"%{q}%"),
                    ).fetchall()
                else:
                    rows = conn.execute("SELECT * FROM users WHERE is_banned=0 ORDER BY created_at DESC LIMIT 20").fetchall()
                return self._send_json({"items": [_serialize_user(conn, r, viewer_id) for r in rows]})

        # Notifications
        if path == "/api/notifications":
            user = self._require_auth()
            if not user:
                return
            with db_tx() as conn:
                rows = conn.execute(
                    "SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50",
                    (user["id"],),
                ).fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})

        # DM Conversations List
        if path == "/api/messages/threads":
            user = self._require_auth()
            if not user:
                return
            uid = user["id"]
            with db_tx() as conn:
                rows = conn.execute(
                    """
                    SELECT m.*, u.username, u.display_name, u.avatar_url
                    FROM messages m
                    JOIN users u ON u.id = CASE WHEN m.sender_id = ? THEN m.recipient_id ELSE m.sender_id END
                    WHERE m.sender_id = ? OR m.recipient_id = ?
                    ORDER BY m.created_at DESC
                    """,
                    (uid, uid, uid),
                ).fetchall()
                seen = set()
                threads = []
                for r in rows:
                    peer_id = r["recipient_id"] if r["sender_id"] == uid else r["sender_id"]
                    if peer_id in seen:
                        continue
                    seen.add(peer_id)
                    threads.append(
                        {
                            "peer_id": peer_id,
                            "username": r["username"],
                            "display_name": r["display_name"],
                            "avatar_url": r["avatar_url"] or "",
                            "last_message": r["content"],
                            "last_at": r["created_at"],
                        }
                    )
                return self._send_json({"items": threads})

        # DM Messages with peer
        m = re.match(r"^/api/messages/([^/]+)$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            peer_id = m.group(1)
            uid = user["id"]
            with db_tx() as conn:
                rows = conn.execute(
                    """
                    SELECT * FROM messages
                    WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?)
                    ORDER BY created_at ASC LIMIT 200
                    """,
                    (uid, peer_id, peer_id, uid),
                ).fetchall()
                conn.execute("UPDATE messages SET is_read=1 WHERE sender_id=? AND recipient_id=?", (peer_id, uid))
                return self._send_json({"items": [dict(r) for r in rows]})

        # Live Rooms List
        if path == "/api/live/rooms":
            with db_tx() as conn:
                rows = conn.execute(
                    """
                    SELECT lr.*, u.username AS host_username, u.display_name AS host_display_name, u.avatar_url AS host_avatar_url
                    FROM live_rooms lr JOIN users u ON u.id = lr.host_id
                    WHERE lr.status = 'live'
                    ORDER BY lr.viewer_count DESC, lr.started_at DESC
                    """
                ).fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})

        # Live Room SSE Stream
        m = re.match(r"^/api/live/rooms/([^/]+)/stream$", path)
        if m:
            room_id = m.group(1)
            q: queue.Queue = queue.Queue(maxsize=100)
            with _sse_lock:
                _room_subscribers.setdefault(room_id, []).append(q)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self._set_security_headers()
            self.end_headers()
            try:
                self.wfile.write(f"data: {json.dumps({'type':'connected','room_id':room_id})}\n\n".encode("utf-8"))
                self.wfile.flush()
                while True:
                    try:
                        event = q.get(timeout=15)
                        payload = json.dumps(event, ensure_ascii=False)
                        self.wfile.write(f"data: {payload}\n\n".encode("utf-8"))
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": keepalive\n\n")
                        self.wfile.flush()
            except Exception:
                pass
            finally:
                with _sse_lock:
                    subs = _room_subscribers.get(room_id, [])
                    if q in subs:
                        subs.remove(q)
            return

        # Live Room Comments & Signaling Poll
        m = re.match(r"^/api/live/rooms/([^/]+)/comments$", path)
        if m:
            room_id = m.group(1)
            with db_tx() as conn:
                rows = conn.execute(
                    """
                    SELECT lc.*, u.username, u.display_name
                    FROM live_comments lc JOIN users u ON u.id = lc.user_id
                    WHERE lc.room_id = ?
                    ORDER BY lc.created_at DESC LIMIT 80
                    """,
                    (room_id,),
                ).fetchall()
                return self._send_json({"items": [dict(r) for r in reversed(rows)]})

        # Public report categories
        if path == "/api/report-categories":
            return self._send_json({
                "categories": [
                    {"id": k, "priority": v[0], "label_ar": v[1]}
                    for k, v in REPORT_CATEGORIES.items()
                ]
            })

        # Current user's appeals
        if path == "/api/appeals/me":
            user = self._require_auth()
            if not user:
                return
            with db_tx() as conn:
                rows = conn.execute(
                    "SELECT * FROM appeals WHERE user_id=? ORDER BY created_at DESC LIMIT 30",
                    (user["id"],),
                ).fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})

        # Moderator/Owner: Engine status
        if path == "/api/admin/moderation-status":
            mod = self._require_moderator()
            if not mod:
                return
            return self._send_json({"engines": get_engine_status(), "role": mod.get("role")})

        # Moderator/Owner: Moderation audit logs
        if path == "/api/admin/moderation-logs":
            mod = self._require_moderator()
            if not mod:
                return
            with db_tx() as conn:
                rows = conn.execute(
                    "SELECT * FROM moderation_logs ORDER BY created_at DESC LIMIT 100"
                ).fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})

        # Moderator/Owner: Appeals queue
        if path == "/api/admin/appeals":
            mod = self._require_moderator()
            if not mod:
                return
            with db_tx() as conn:
                rows = conn.execute(
                    """
                    SELECT a.*, u.username AS appellant_username, u.display_name AS appellant_display_name
                    FROM appeals a JOIN users u ON u.id = a.user_id
                    ORDER BY CASE a.status WHEN 'open' THEN 0 ELSE 1 END, a.created_at DESC
                    LIMIT 100
                    """
                ).fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})

        # Owner/Admin: Moderators list
        if path == "/api/admin/moderators":
            admin = self._require_admin()
            if not admin:
                return
            with db_tx() as conn:
                rows = conn.execute(
                    """
                    SELECT id, username, display_name, email, role, is_banned, created_at
                    FROM users WHERE role IN ('owner','admin','moderator')
                    ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, created_at ASC
                    """
                ).fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})

        # Admin / Moderator Overview (priority-sorted reports)
        if path == "/api/admin/overview":
            admin = self._require_moderator()
            if not admin:
                return
            with db_tx() as conn:
                stats = {
                    "users_count": conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"],
                    "posts_count": conn.execute("SELECT COUNT(*) AS c FROM posts WHERE status='active'").fetchone()["c"],
                    "open_reports": conn.execute("SELECT COUNT(*) AS c FROM reports WHERE status='open'").fetchone()["c"],
                    "critical_reports": conn.execute("SELECT COUNT(*) AS c FROM reports WHERE status='open' AND priority='critical'").fetchone()["c"],
                    "open_appeals": conn.execute("SELECT COUNT(*) AS c FROM appeals WHERE status='open'").fetchone()["c"],
                    "auto_blocks": conn.execute("SELECT COUNT(*) AS c FROM moderation_logs WHERE actor_role='auto_ai' AND action IN ('auto_block', 'auto_ban_user')").fetchone()["c"],
                    "live_rooms": conn.execute("SELECT COUNT(*) AS c FROM live_rooms WHERE status='live'").fetchone()["c"],
                }
                reports = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT r.*, u.username AS reporter_username
                        FROM reports r JOIN users u ON u.id = r.reporter_id
                        ORDER BY
                            CASE r.status WHEN 'open' THEN 0 ELSE 1 END,
                            CASE r.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
                            r.created_at DESC
                        LIMIT 100
                        """
                    ).fetchall()
                ]
                sync_logs = [
                    dict(r)
                    for r in conn.execute("SELECT * FROM global_sync_logs ORDER BY created_at DESC LIMIT 20").fetchall()
                ]
                return self._send_json({
                    "stats": stats,
                    "reports": reports,
                    "sync_logs": sync_logs,
                    "engines": get_engine_status(),
                    "role": admin.get("role"),
                })


        # Virtual Live Gift Catalog
        if path == "/api/gifts":
            with db_tx() as conn:
                rows = conn.execute("SELECT * FROM gift_catalog ORDER BY coin_cost ASC").fetchall()
                return self._send_json({"items": [dict(r) for r in rows], "note": "Virtual demo coins until Play Billing/Stripe is connected."})

        # Current User Wallet
        if path == "/api/wallet":
            user = self._require_auth()
            if not user:
                return
            with db_tx() as conn:
                conn.execute(
                    "INSERT OR IGNORE INTO wallets (user_id, coins_balance, earned_coins, updated_at) VALUES (?, 500, 0, ?)",
                    (user["id"], now_ts()),
                )
                w = conn.execute("SELECT * FROM wallets WHERE user_id=?", (user["id"],)).fetchone()
                return self._send_json({"wallet": dict(w)})

        # Active Sponsored Ads
        if path == "/api/ads":
            with db_tx() as conn:
                rows = conn.execute("SELECT * FROM ads WHERE status='active' ORDER BY created_at DESC LIMIT 20").fetchall()
                items = [dict(r) for r in rows]
                for a in items:
                    conn.execute("UPDATE ads SET impressions = impressions + 1 WHERE id=?", (a["id"],))
                return self._send_json({"items": items})

        # Admin: All Ads
        if path == "/api/admin/ads":
            admin = self._require_admin()
            if not admin:
                return
            with db_tx() as conn:
                rows = conn.execute("SELECT * FROM ads ORDER BY created_at DESC").fetchall()
                return self._send_json({"items": [dict(r) for r in rows]})

        # Public Featured Creators List
        if path == "/api/creators":
            viewer = self._current_user()
            viewer_id = viewer["id"] if viewer else None
            with db_tx() as conn:
                rows = conn.execute(
                    "SELECT * FROM users WHERE is_banned=0 AND (is_verified=1 OR role='admin') ORDER BY created_at DESC LIMIT 30"
                ).fetchall()
                return self._send_json({"items": [_serialize_user(conn, r, viewer_id) for r in rows]})

        # Serve Uploaded Media
        if path.startswith("/uploads/"):
            rel = path[len("/uploads/"):]
            safe_name = Path(rel).name
            return self._serve_file(UPLOADS_DIR / safe_name)

        # Serve Admin Dashboard
        if path == "/admin" or path == "/admin/":
            return self._serve_file(ADMIN_DIR / "index.html")

        # Serve Frontend Static Assets
        if path == "/" or path == "":
            return self._serve_file(FRONTEND_DIR / "index.html")
        candidate = (FRONTEND_DIR / path.lstrip("/")).resolve()
        if str(candidate).startswith(str(FRONTEND_DIR.resolve())) and candidate.is_file():
            return self._serve_file(candidate)
        return self._serve_file(FRONTEND_DIR / "index.html")

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            body = self._read_json()
        except Exception as exc:
            return self._send_json({"error": f"Invalid JSON body: {exc}"}, 400)

        # Create a Help Center support ticket
        if path == "/api/support/tickets":
            user = self._require_auth()
            if not user:
                return
            category = (body.get("category") or "other").strip()[:40]
            subject = (body.get("subject") or "").strip()[:120]
            message = (body.get("message") or "").strip()[:3000]
            if len(subject) < 4 or len(message) < 10:
                return self._send_json({"error": "يرجى كتابة عنوان واضح وتفاصيل لا تقل عن 10 أحرف"}, 400)
            ticket_id = new_id("help")
            ts = now_ts()
            with db_tx() as conn:
                conn.execute("INSERT INTO support_tickets (id,user_id,category,subject,message,status,created_at,updated_at) VALUES (?,?,?,?,?,'open',?,?)",
                    (ticket_id,user["id"],category,subject,message,ts,ts))
            return self._send_json({"id":ticket_id,"status":"open","message":"تم استلام طلب المساعدة"},201)
        # Register with Email
        if path == "/api/auth/register":
            email = (body.get("email") or "").strip().lower()
            password = body.get("password") or ""
            username = (body.get("username") or "").strip().lower()
            display_name = (body.get("display_name") or username).strip()[:40]
            country = (body.get("country") or "IQ").strip()[:4].upper()
            language = (body.get("language") or "ar").strip()[:8].lower()

            if not EMAIL_RE.match(email):
                return self._send_json({"error": "Invalid email address"}, 400)
            if len(password) < 6:
                return self._send_json({"error": "Password must be at least 6 characters"}, 400)
            if not USERNAME_RE.match(username):
                return self._send_json({"error": "Username must be 3-24 chars (letters, numbers, dot, underscore)"}, 400)

            with db_tx() as conn:
                if conn.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
                    return self._send_json({"error": "Email already registered"}, 409)
                if conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
                    return self._send_json({"error": "Username already taken"}, 409)
                uid = new_id("usr")
                ts = now_ts()
                conn.execute(
                    """
                    INSERT INTO users (id, username, email, password_hash, display_name, country, language, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (uid, username, email, hash_password(password), display_name, country, language, ts, ts),
                )
                row = conn.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
                token = create_token(uid, username, "user")
                return self._send_json({"token": token, "user": _serialize_user(conn, row, uid)}, 201)

        # Login with Email
        if path == "/api/auth/login":
            email = (body.get("email") or "").strip().lower()
            password = body.get("password") or ""
            with db_tx() as conn:
                row = conn.execute("SELECT * FROM users WHERE email=? OR username=?", (email, email)).fetchone()
                if not row or not verify_password(password, row["password_hash"]):
                    return self._send_json({"error": "Invalid credentials"}, 401)
                if row["is_banned"]:
                    return self._send_json({"error": "Account is suspended"}, 403)
                token = create_token(row["id"], row["username"], row["role"])
                return self._send_json({"token": token, "user": _serialize_user(conn, row, row["id"])})

        # Google Identity Services: verify the ID token on the server before creating a session.
        if path == "/api/auth/google":
            try:
                claims = verify_google_credential((body.get("credential") or "").strip(), GOOGLE_CLIENT_ID)
            except ValueError as exc:
                return self._send_json({"error": str(exc)}, 401)
            email = claims["email"].strip().lower()
            display_name = (claims.get("name") or email.split("@", 1)[0]).strip()[:40]
            base_username = re.sub(r"[^a-zA-Z0-9._]", "_", email.split("@", 1)[0]).strip("._")[:20] or "google_user"
            with db_tx() as conn:
                row = conn.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
                if row and row["is_banned"]:
                    return self._send_json({"error": "Account is suspended"}, 403)
                if not row:
                    username = base_username
                    suffix = 1
                    while conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
                        username = f"{base_username[:19]}{suffix}"
                        suffix += 1
                    uid, ts = new_id("usr"), now_ts()
                    conn.execute(
                        """INSERT INTO users
                        (id, username, email, password_hash, display_name, avatar_url, auth_provider, country, language, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, 'google', 'IQ', 'ar', ?, ?)""",
                        (uid, username, email, hash_password(secrets.token_urlsafe(32)), display_name,
                         (claims.get("picture") or "")[:1000], ts, ts),
                    )
                    row = conn.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
                token = create_token(row["id"], row["username"], row["role"])
                return self._send_json({"token": token, "user": _serialize_user(conn, row, row["id"])})

        # Facebook is not enabled until a Facebook App ID/Secret and its redirect URI are configured.
        if path == "/api/auth/facebook":
            note = verify_oauth_placeholder_note("facebook")
            return self._send_json({"error": "Facebook sign-in is not configured yet", **note}, 501)

        # Push Notification Device Token Registration (FCM)
        if path == "/api/me/device-token":
            user = self._require_auth()
            if not user:
                return
            token_val = (body.get("token") or "").strip()
            platform = (body.get("platform") or "android").strip().lower()[:20]
            if not token_val or len(token_val) < 10:
                return self._send_json({"error": "Invalid device token"}, 400)
            with db_tx() as conn:
                ts = now_ts()
                conn.execute(
                    """INSERT INTO device_tokens (id, user_id, token, platform, updated_at)
                       VALUES (?, ?, ?, ?, ?)
                       ON CONFLICT(token) DO UPDATE SET user_id=excluded.user_id, platform=excluded.platform, updated_at=excluded.updated_at""",
                    (new_id("dtok"), user["id"], token_val[:512], platform, ts),
                )
            return self._send_json({"ok": True, "platform": platform})

        # Upload Media (Base64)
        if path == "/api/upload":
            user = self._require_auth()
            if not user:
                return
            filename = Path(body.get("filename") or "upload.bin").name
            ext = Path(filename).suffix.lower()
            if ext not in ALLOWED_MEDIA_EXTS:
                return self._send_json({"error": f"Unsupported file format: {ext}"}, 400)
            data_b64 = body.get("data_base64") or ""
            if "," in data_b64:
                data_b64 = data_b64.split(",", 1)[1]
            try:
                raw = base64.b64decode(data_b64)
            except Exception:
                return self._send_json({"error": "Invalid base64 media data"}, 400)
            if len(raw) > MAX_UPLOAD_BYTES:
                return self._send_json({"error": "File exceeds max upload limit"}, 413)
            out_name = f"{new_id('med')}{ext}"
            (UPLOADS_DIR / out_name).write_bytes(raw)
            return self._send_json(
                {
                    "url": f"/uploads/{out_name}",
                    "filename": out_name,
                    "media_type": "video" if ext in {".mp4", ".webm", ".mov"} else "image",
                    "size_bytes": len(raw),
                },
                201,
            )

        # Create Post
        if path == "/api/posts":
            user = self._require_auth()
            if not user:
                return
            media_url = (body.get("media_url") or "").strip()
            media_type = body.get("media_type") or "video"
            if not media_url:
                return self._send_json({"error": "media_url is required"}, 400)
            if media_type not in ("video", "image"):
                return self._send_json({"error": "media_type must be video or image"}, 400)
            privacy = body.get("privacy") or "public"
            if privacy not in ("public", "friends", "private"):
                privacy = "public"
            pid = new_id("pst")
            caption_txt = (body.get("caption") or "").strip()[:500]
            hashtags_raw = body.get("hashtags") or ""
            if isinstance(hashtags_raw, list):
                hashtags = ",".join(str(h).strip() for h in hashtags_raw if str(h).strip())
            else:
                hashtags = ",".join(h.strip() for h in str(hashtags_raw).split(",") if h.strip())
            # v10.7 Automated AI Safety screening + Immediate Account Ban for explicit/illegal/crime content
            mod_res = screen_content(f"{caption_txt} {hashtags} {media_url}")
            if mod_res["action"] == "block":
                should_ban = mod_res["severity"] in ("critical", "high") and user.get("role") != "owner"
                with db_tx() as conn:
                    _log_mod(conn, "system", "auto_ai", mod_res["engine"], "auto_ban_user" if should_ban else "auto_block", "post", pid, mod_res["category"], mod_res["severity"], mod_res["reason"])
                    if should_ban:
                        conn.execute("UPDATE users SET is_banned=1, updated_at=? WHERE id=?", (now_ts(), user["id"]))
                return self._send_json({
                    "error": (
                        "تم رفض الفيديو وحظر حسابك فوراً لمخالفة سياسة الأمان (محتوى إباحي أو غير قانوني أو جرائم)."
                        if should_ban
                        else "تم رفض المنشور تلقائياً لمخالفته سياسة الأمان في تكك 2"
                    ),
                    "code": "ACCOUNT_BANNED" if should_ban else "POLICY_VIOLATION",
                    "banned": should_ban,
                    "category": mod_res["category"],
                    "severity": mod_res["severity"],
                    "engine": mod_res["engine"],
                }, 403 if should_ban else 400)
            with db_tx() as conn:
                if mod_res["action"] == "flag":
                    _log_mod(conn, "system", "auto_ai", mod_res["engine"], "auto_flag", "post", pid, mod_res["category"], mod_res["severity"], mod_res["reason"])
                conn.execute(
                    """
                    INSERT INTO posts (
                        id, user_id, media_type, media_url, thumbnail_url, caption, hashtags,
                        music_title, music_license, privacy, country, language, category,
                        duration_sec, source_type, source_name, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'user', ?, ?)
                    """,
                    (
                        pid,
                        user["id"],
                        media_type,
                        media_url,
                        (body.get("thumbnail_url") or "").strip(),
                        (body.get("caption") or "").strip()[:500],
                        hashtags[:250],
                        (body.get("music_title") or "Original Audio").strip()[:120],
                        (body.get("music_license") or "Original / Licensed").strip()[:120],
                        privacy,
                        (body.get("country") or user["country"]).upper()[:4],
                        (body.get("language") or user["language"]).lower()[:8],
                        (body.get("category") or "general").lower()[:32],
                        float(body.get("duration_sec") or 0),
                        user["display_name"],
                        now_ts(),
                    ),
                )
                row = conn.execute(
                    """
                    SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
                           u.avatar_url AS author_avatar_url, u.is_verified AS author_is_verified,
                           u.is_private AS author_is_private
                    FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id=?
                    """,
                    (pid,),
                ).fetchone()
                return self._send_json({"post": _serialize_post(conn, row, user["id"])}, 201)

        # Increment Post View
        m = re.match(r"^/api/posts/([^/]+)/view$", path)
        if m:
            pid = m.group(1)
            with db_tx() as conn:
                conn.execute("UPDATE posts SET views_count = views_count + 1 WHERE id=?", (pid,))
                row = conn.execute("SELECT views_count FROM posts WHERE id=?", (pid,)).fetchone()
                return self._send_json({"views_count": row["views_count"] if row else 0})

        # Toggle Like
        m = re.match(r"^/api/posts/([^/]+)/like$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            pid = m.group(1)
            with db_tx() as conn:
                post = conn.execute("SELECT user_id FROM posts WHERE id=?", (pid,)).fetchone()
                if not post:
                    return self._send_json({"error": "Post not found"}, 404)
                exists = conn.execute("SELECT 1 FROM likes WHERE user_id=? AND post_id=?", (user["id"], pid)).fetchone()
                if exists:
                    conn.execute("DELETE FROM likes WHERE user_id=? AND post_id=?", (user["id"], pid))
                    liked = False
                else:
                    conn.execute("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)", (user["id"], pid, now_ts()))
                    liked = True
                    _create_notification(conn, post["user_id"], user["id"], "like", f"@{user['username']} أعجب بمنشورك", "post", pid)
                cnt = conn.execute("SELECT COUNT(*) AS c FROM likes WHERE post_id=?", (pid,)).fetchone()["c"]
                return self._send_json({"liked": liked, "likes_count": cnt})

        # Toggle Bookmark
        m = re.match(r"^/api/posts/([^/]+)/bookmark$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            pid = m.group(1)
            with db_tx() as conn:
                exists = conn.execute("SELECT 1 FROM bookmarks WHERE user_id=? AND post_id=?", (user["id"], pid)).fetchone()
                if exists:
                    conn.execute("DELETE FROM bookmarks WHERE user_id=? AND post_id=?", (user["id"], pid))
                    return self._send_json({"bookmarked": False})
                conn.execute("INSERT INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)", (user["id"], pid, now_ts()))
                return self._send_json({"bookmarked": True})

        # Toggle Repost
        m = re.match(r"^/api/posts/([^/]+)/repost$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            pid = m.group(1)
            with db_tx() as conn:
                post = conn.execute("SELECT user_id FROM posts WHERE id=?", (pid,)).fetchone()
                if not post:
                    return self._send_json({"error": "Post not found"}, 404)
                exists = conn.execute("SELECT 1 FROM reposts WHERE user_id=? AND post_id=?", (user["id"], pid)).fetchone()
                if exists:
                    conn.execute("DELETE FROM reposts WHERE user_id=? AND post_id=?", (user["id"], pid))
                    reposted = False
                else:
                    conn.execute("INSERT INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)", (user["id"], pid, now_ts()))
                    reposted = True
                    if post["user_id"] != user["id"]:
                        _create_notification(conn, post["user_id"], user["id"], "repost", f"@{user['username']} أعاد نشر فيديوك", "post", pid)
                cnt = conn.execute("SELECT COUNT(*) AS c FROM reposts WHERE post_id=?", (pid,)).fetchone()["c"]
                return self._send_json({"reposted": reposted, "reposts_count": cnt})

        # Toggle comment like / save / repost
        m = re.match(r"^/api/comments/([^/]+)/(like|save|repost)$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            comment_id, action = m.group(1), m.group(2)
            table = {"like": "comment_likes", "save": "saved_comments", "repost": "comment_reposts"}[action]
            with db_tx() as conn:
                comment = conn.execute("SELECT id, user_id, content FROM comments WHERE id=?", (comment_id,)).fetchone()
                if not comment:
                    return self._send_json({"error": "Comment not found"}, 404)
                exists = conn.execute(f"SELECT 1 FROM {table} WHERE user_id=? AND comment_id=?", (user["id"], comment_id)).fetchone()
                if exists:
                    conn.execute(f"DELETE FROM {table} WHERE user_id=? AND comment_id=?", (user["id"], comment_id))
                    active = False
                else:
                    conn.execute(f"INSERT INTO {table} (user_id, comment_id, created_at) VALUES (?, ?, ?)", (user["id"], comment_id, now_ts()))
                    active = True
                    if action in ("like", "repost") and comment["user_id"] != user["id"]:
                        label = "أعجب بتعليقك" if action == "like" else "أعاد نشر تعليقك"
                        _create_notification(conn, comment["user_id"], user["id"], "comment_" + action, f"@{user['username']} {label}", "comment", comment_id)
                count = conn.execute(f"SELECT COUNT(*) AS c FROM {table} WHERE comment_id=?", (comment_id,)).fetchone()["c"]
                payload = {"like": {"liked": active, "likes_count": count}, "save": {"saved": active}, "repost": {"reposted": active, "reposts_count": count}}[action]
                return self._send_json(payload)

        # Add Comment or a reply to a specific comment
        m = re.match(r"^/api/posts/([^/]+)/comments$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            pid = m.group(1)
            content = (body.get("content") or "").strip()[:500]
            requested_parent = (body.get("parent_id") or "").strip()
            requested_reply_to = (body.get("reply_to_comment_id") or requested_parent).strip()
            if not content:
                return self._send_json({"error": "Comment content required"}, 400)
            cid = new_id("cmt")
            mod_res = screen_content(content)
            if mod_res["action"] == "block":
                with db_tx() as conn:
                    _log_mod(conn, "system", "auto_ai", mod_res["engine"], "auto_block", "comment", cid, mod_res["category"], mod_res["severity"], mod_res["reason"])
                return self._send_json({
                    "error": "تم منع التعليق تلقائياً لمخالفته سياسة الأمان في تكك 2",
                    "code": "POLICY_VIOLATION",
                    "category": mod_res["category"],
                    "severity": mod_res["severity"],
                    "engine": mod_res["engine"],
                }, 400)
            with db_tx() as conn:
                post = conn.execute("SELECT user_id FROM posts WHERE id=?", (pid,)).fetchone()
                if not post:
                    return self._send_json({"error": "Post not found"}, 404)
                parent_id = None
                reply_to_comment_id = None
                notify_user_id = post["user_id"]
                if requested_parent:
                    target = conn.execute("SELECT c.id, c.post_id, c.user_id, c.parent_id, u.username, u.display_name FROM comments c JOIN users u ON u.id=c.user_id WHERE c.id=?", (requested_reply_to,)).fetchone()
                    if not target or target["post_id"] != pid:
                        return self._send_json({"error": "تعذر العثور على التعليق الذي تريد الرد عليه"}, 404)
                    parent_id = target["parent_id"] or target["id"]
                    reply_to_comment_id = target["id"]
                    notify_user_id = target["user_id"]
                conn.execute(
                    "INSERT INTO comments (id, post_id, user_id, content, parent_id, reply_to_comment_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (cid, pid, user["id"], content, parent_id, reply_to_comment_id, now_ts()),
                )
                if notify_user_id != user["id"]:
                    ntype = "comment_reply" if parent_id else "comment"
                    nmsg = f"@{user['username']} رد على تعليقك: {content[:60]}" if parent_id else f"@{user['username']} علّق: {content[:60]}"
                    _create_notification(conn, notify_user_id, user["id"], ntype, nmsg, "comment" if parent_id else "post", reply_to_comment_id or pid)
                cnt = conn.execute("SELECT COUNT(*) AS c FROM comments WHERE post_id=?", (pid,)).fetchone()["c"]
                return self._send_json({
                    "comment": {
                        "id": cid, "post_id": pid, "user_id": user["id"], "username": user["username"],
                        "display_name": user["display_name"], "avatar_url": user["avatar_url"] or "",
                        "is_verified": bool(user["is_verified"]), "content": content,
                        "parent_id": parent_id, "reply_to_comment_id": reply_to_comment_id,
                        "reply_to_username": target["username"] if requested_parent else "",
                        "reply_to_display_name": target["display_name"] if requested_parent else "",
                        "likes_count": 0, "liked": False, "saved": False, "reposted": False,
                        "created_at": now_ts(),
                    },
                    "comments_count": cnt,
                }, 201)

        # Follow / Unfollow
        m = re.match(r"^/api/users/([^/]+)/follow$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            target_id = m.group(1)
            if target_id == user["id"]:
                return self._send_json({"error": "Cannot follow yourself"}, 400)
            with db_tx() as conn:
                exists = conn.execute(
                    "SELECT 1 FROM follows WHERE follower_id=? AND following_id=?", (user["id"], target_id)
                ).fetchone()
                if exists:
                    conn.execute("DELETE FROM follows WHERE follower_id=? AND following_id=?", (user["id"], target_id))
                    following = False
                else:
                    conn.execute(
                        "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)",
                        (user["id"], target_id, now_ts()),
                    )
                    following = True
                    _create_notification(conn, target_id, user["id"], "follow", f"@{user['username']} بدأ بمتابعتك", "user", user["id"])
                cnt = conn.execute("SELECT COUNT(*) AS c FROM follows WHERE following_id=?", (target_id,)).fetchone()["c"]
                return self._send_json({"is_following": following, "followers_count": cnt})

        # Block / Unblock
        m = re.match(r"^/api/users/([^/]+)/block$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            target_id = m.group(1)
            if target_id == user["id"]:
                return self._send_json({"error": "Cannot block yourself"}, 400)
            with db_tx() as conn:
                exists = conn.execute(
                    "SELECT 1 FROM blocks WHERE blocker_id=? AND blocked_id=?", (user["id"], target_id)
                ).fetchone()
                if exists:
                    conn.execute("DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?", (user["id"], target_id))
                    return self._send_json({"is_blocked": False})
                conn.execute(
                    "INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)",
                    (user["id"], target_id, now_ts()),
                )
                conn.execute(
                    "DELETE FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)",
                    (user["id"], target_id, target_id, user["id"]),
                )
                return self._send_json({"is_blocked": True})

        # Report Content / User / Live (v7 priority classification)
        if path == "/api/reports":
            user = self._require_auth()
            if not user:
                return
            t_type = body.get("target_type") or "post"
            t_id = (body.get("target_id") or "").strip()
            reason = (body.get("reason") or "inappropriate").strip()[:100]
            category_in = (body.get("category") or "").strip()
            details = (body.get("details") or "").strip()[:500]
            if t_type not in ("post", "user", "live", "comment") or not t_id:
                return self._send_json({"error": "Invalid report target"}, 400)
            cat, priority = classify_report_priority(category_in, f"{reason} {details}")
            rid = new_id("rpt")
            with db_tx() as conn:
                if t_type == "comment" and not conn.execute("SELECT 1 FROM comments WHERE id=?", (t_id,)).fetchone():
                    return self._send_json({"error": "Comment not found"}, 404)
                conn.execute(
                    "INSERT INTO reports (id, reporter_id, target_type, target_id, reason, category, priority, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (rid, user["id"], t_type, t_id, reason, cat, priority, details, now_ts()),
                )
                if priority in ("critical", "high"):
                    _log_mod(conn, user["id"], "user_report", "priority_queue", f"report_{priority}", t_type, t_id, cat, priority, f"Report {rid}: {reason}")
            return self._send_json({"id": rid, "status": "open", "category": cat, "priority": priority}, 201)

        # Submit Appeal
        if path == "/api/appeals":
            user = self._require_auth()
            if not user:
                return
            msg = (body.get("message") or "").strip()[:1000]
            if not msg:
                return self._send_json({"error": "يرجى كتابة سبب الاستئناف"}, 400)
            t_type = (body.get("target_type") or "post").strip()[:32]
            t_id = (body.get("target_id") or "").strip()[:120]
            report_id = (body.get("report_id") or "").strip()[:120]
            aid = new_id("apl")
            with db_tx() as conn:
                conn.execute(
                    "INSERT INTO appeals (id, user_id, report_id, target_type, target_id, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)",
                    (aid, user["id"], report_id, t_type, t_id, msg, now_ts()),
                )
                _log_mod(conn, user["id"], "user", "appeals", "appeal_submitted", t_type, t_id, "other", "normal", f"Appeal {aid}")
            return self._send_json({"id": aid, "status": "open"}, 201)

        # Send Direct Message
        if path == "/api/messages":
            user = self._require_auth()
            if not user:
                return
            recipient_id = (body.get("recipient_id") or "").strip()
            content = (body.get("content") or "").strip()[:1000]
            if not recipient_id or not content:
                return self._send_json({"error": "recipient_id and content are required"}, 400)
            with db_tx() as conn:
                if _is_blocked(conn, user["id"], recipient_id):
                    return self._send_json({"error": "Cannot message this user"}, 403)
                mid = new_id("msg")
                ts = now_ts()
                conn.execute(
                    "INSERT INTO messages (id, sender_id, recipient_id, content, created_at) VALUES (?, ?, ?, ?, ?)",
                    (mid, user["id"], recipient_id, content, ts),
                )
                _create_notification(conn, recipient_id, user["id"], "message", f"رسالة جديدة من @{user['username']}", "user", user["id"])
                return self._send_json(
                    {"message": {"id": mid, "sender_id": user["id"], "recipient_id": recipient_id, "content": content, "created_at": ts}},
                    201,
                )

        # Mark Notifications Read
        if path == "/api/notifications/read":
            user = self._require_auth()
            if not user:
                return
            with db_tx() as conn:
                conn.execute("UPDATE notifications SET is_read=1 WHERE user_id=?", (user["id"],))
            return self._send_json({"ok": True})

        # Create Live Room
        if path == "/api/live/rooms":
            user = self._require_auth()
            if not user:
                return
            title = (body.get("title") or f"بث مباشر مع @{user['username']}").strip()[:120]
            rid = new_id("live")
            ts = now_ts()
            with db_tx() as conn:
                conn.execute(
                    """
                    INSERT INTO live_rooms (id, host_id, title, category, language, country, status, viewer_count, started_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'live', 1, ?)
                    """,
                    (rid, user["id"], title, body.get("category") or "general", user["language"], user["country"], ts),
                )
                room = dict(conn.execute("SELECT * FROM live_rooms WHERE id=?", (rid,)).fetchone())
            return self._send_json({"room": room}, 201)

        # Join Live Room (Viewer Counter)
        m = re.match(r"^/api/live/rooms/([^/]+)/join$", path)
        if m:
            room_id = m.group(1)
            user = self._current_user()
            with db_tx() as conn:
                room = conn.execute("SELECT * FROM live_rooms WHERE id=?", (room_id,)).fetchone()
                if not room or room["status"] != "live":
                    return self._send_json({"error": "Live room not active"}, 404)
                if user and conn.execute(
                    "SELECT 1 FROM live_bans WHERE room_id=? AND banned_user_id=?", (room_id, user["id"])
                ).fetchone():
                    return self._send_json({"error": "You are banned from this live stream"}, 403)
                conn.execute("UPDATE live_rooms SET viewer_count = viewer_count + 1 WHERE id=?", (room_id,))
                vc = conn.execute("SELECT viewer_count FROM live_rooms WHERE id=?", (room_id,)).fetchone()["viewer_count"]
            _broadcast_room(room_id, "viewer_count", {"viewer_count": vc})
            return self._send_json({"viewer_count": vc})

        # Post Live Comment
        m = re.match(r"^/api/live/rooms/([^/]+)/comments$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            room_id = m.group(1)
            content = (body.get("content") or "").strip()[:300]
            if not content:
                return self._send_json({"error": "Comment content required"}, 400)
            mod_res = screen_content(content)
            if mod_res["action"] == "block":
                with db_tx() as conn:
                    _log_mod(conn, "system", "auto_ai", mod_res["engine"], "auto_block", "live_comment", room_id, mod_res["category"], mod_res["severity"], mod_res["reason"])
                return self._send_json({
                    "error": "تم منع التعليق في البث تلقائياً لمخالفته سياسة الأمان في تكك 2",
                    "code": "POLICY_VIOLATION",
                    "category": mod_res["category"],
                    "severity": mod_res["severity"],
                    "engine": mod_res["engine"],
                }, 400)
            with db_tx() as conn:
                room = conn.execute("SELECT * FROM live_rooms WHERE id=?", (room_id,)).fetchone()
                if not room or room["status"] != "live":
                    return self._send_json({"error": "Live room ended"}, 404)
                if conn.execute(
                    "SELECT 1 FROM live_bans WHERE room_id=? AND banned_user_id=?", (room_id, user["id"])
                ).fetchone():
                    return self._send_json({"error": "Banned from commenting in this live room"}, 403)
                cid = new_id("lcmt")
                ts = now_ts()
                conn.execute(
                    "INSERT INTO live_comments (id, room_id, user_id, content, created_at) VALUES (?, ?, ?, ?, ?)",
                    (cid, room_id, user["id"], content, ts),
                )
            comment = {"id": cid, "room_id": room_id, "user_id": user["id"], "username": user["username"], "display_name": user["display_name"], "content": content, "created_at": ts}
            _broadcast_room(room_id, "comment", comment)
            return self._send_json({"comment": comment}, 201)

        # Ban User from Live Room
        m = re.match(r"^/api/live/rooms/([^/]+)/ban$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            room_id = m.group(1)
            target_id = (body.get("user_id") or "").strip()
            with db_tx() as conn:
                room = conn.execute("SELECT * FROM live_rooms WHERE id=?", (room_id,)).fetchone()
                if not room:
                    return self._send_json({"error": "Room not found"}, 404)
                if room["host_id"] != user["id"] and user["role"] != "admin":
                    return self._send_json({"error": "Only host or admin can ban users"}, 403)
                conn.execute(
                    "INSERT OR IGNORE INTO live_bans (room_id, banned_user_id, created_at) VALUES (?, ?, ?)",
                    (room_id, target_id, now_ts()),
                )
            _broadcast_room(room_id, "user_banned", {"user_id": target_id})
            return self._send_json({"ok": True, "banned_user_id": target_id})

        # End Live Room
        m = re.match(r"^/api/live/rooms/([^/]+)/end$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            room_id = m.group(1)
            with db_tx() as conn:
                room = conn.execute("SELECT * FROM live_rooms WHERE id=?", (room_id,)).fetchone()
                if not room:
                    return self._send_json({"error": "Room not found"}, 404)
                if room["host_id"] != user["id"] and user["role"] != "admin":
                    return self._send_json({"error": "Only host or admin can end stream"}, 403)
                conn.execute("UPDATE live_rooms SET status='ended', ended_at=? WHERE id=?", (now_ts(), room_id))
            _broadcast_room(room_id, "ended", {"room_id": room_id})
            return self._send_json({"status": "ended"})

        # WebRTC Signaling Relay
        m = re.match(r"^/api/live/rooms/([^/]+)/signal$", path)
        if m:
            room_id = m.group(1)
            _broadcast_room(room_id, "webrtc_signal", body)
            return self._send_json({"ok": True})


        # Admin: Add official YouTube Shorts Embed (no downloading/copying)
        if path == "/api/admin/youtube-embed":
            admin = self._require_admin()
            if not admin:
                return
            raw_url = (body.get("url") or "").strip()
            try:
                parsed = urllib.parse.urlparse(raw_url if "://" in raw_url else "https://" + raw_url)
                host = (parsed.hostname or "").lower()
                parts = parsed.path.strip("/").split("/")
                vid_id = ""
                if host in ("youtu.be", "www.youtu.be"):
                    vid_id = parts[0]
                elif host in ("youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"):
                    if parts[0] == "watch":
                        vid_id = urllib.parse.parse_qs(parsed.query).get("v", [""])[0]
                    elif len(parts) >= 2 and parts[0] in ("shorts", "embed", "live"):
                        vid_id = parts[1]
                if not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid_id):
                    raise ValueError("Invalid video ID")
            except (ValueError, IndexError):
                return self._send_json({"error": "رابط يوتيوب غير صالح"}, 400)
            embed_url = f"https://www.youtube.com/embed/{vid_id}"
            caption = (body.get("caption") or "YouTube Shorts (Official Embed)").strip()[:500]
            hashtags = (body.get("hashtags") or "#Shorts,#Tikk2").strip()[:250]
            country = (body.get("country") or "IQ").strip().upper()[:4]
            language = (body.get("language") or "ar").strip().lower()[:8]
            category = (body.get("category") or "general").strip().lower()[:32]
            pid = new_id("pst")
            with db_tx() as conn:
                conn.execute(
                    """
                    INSERT INTO posts (
                        id, user_id, media_type, media_url, thumbnail_url, caption, hashtags,
                        music_title, music_license, privacy, country, language, category,
                        source_type, source_name, source_url, status, created_at
                    ) VALUES (?, ?, 'video', ?, ?, ?, ?, 'YouTube Official Player', 'YouTube Embed ToS', 'public', ?, ?, ?, 'youtube_embed', 'YouTube Embed', ?, 'active', ?)
                    """,
                    (
                        pid,
                        admin["id"],
                        embed_url,
                        f"https://i.ytimg.com/vi/{vid_id}/hqdefault.jpg",
                        caption,
                        hashtags,
                        country,
                        language,
                        category,
                        f"https://www.youtube.com/shorts/{vid_id}",
                        now_ts(),
                    ),
                )
                row = conn.execute(
                    """
                    SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
                           u.avatar_url AS author_avatar_url, u.is_verified AS author_is_verified,
                           u.is_private AS author_is_private
                    FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id=?
                    """,
                    (pid,),
                ).fetchone()
                return self._send_json({"post": _serialize_post(conn, row, admin["id"])}, 201)

        # Admin: Sync Licensed Global Content
        if path == "/api/admin/sync-global":
            admin = self._require_admin()
            if not admin:
                return
            provider = (body.get("provider") or "pexels").lower()
            query = (body.get("query") or "nature").strip()
            language = (body.get("language") or "en").strip()
            country = (body.get("country") or "US").strip().upper()
            if provider == "pixabay":
                res = sync_from_pixabay(query=query, language=language, country=country)
            else:
                res = sync_from_pexels(query=query, language=language, country=country)
            return self._send_json(res)

        # Moderator/Owner: Moderate Report
        m = re.match(r"^/api/admin/reports/([^/]+)/action$", path)
        if m:
            admin = self._require_moderator()
            if not admin:
                return
            rid = m.group(1)
            action = (body.get("action") or "dismiss").strip()
            with db_tx() as conn:
                rpt = conn.execute("SELECT * FROM reports WHERE id=?", (rid,)).fetchone()
                if not rpt:
                    return self._send_json({"error": "Report not found"}, 404)
                if action == "hide_post" and rpt["target_type"] == "post":
                    conn.execute("UPDATE posts SET status='hidden' WHERE id=?", (rpt["target_id"],))
                    conn.execute("UPDATE reports SET status='actioned' WHERE id=?", (rid,))
                elif action == "delete_post" and rpt["target_type"] == "post":
                    conn.execute("UPDATE posts SET status='deleted' WHERE id=?", (rpt["target_id"],))
                    conn.execute("UPDATE reports SET status='actioned' WHERE id=?", (rid,))
                elif action == "ban_user" and rpt["target_type"] == "user":
                    conn.execute("UPDATE users SET is_banned=1 WHERE id=?", (rpt["target_id"],))
                    conn.execute("UPDATE reports SET status='actioned' WHERE id=?", (rid,))
                else:
                    conn.execute("UPDATE reports SET status='dismissed' WHERE id=?", (rid,))
                _log_mod(
                    conn,
                    admin["id"],
                    admin.get("role") or "moderator",
                    "human_review",
                    action,
                    rpt["target_type"],
                    rpt["target_id"],
                    rpt["category"] if "category" in rpt.keys() else "other",
                    rpt["priority"] if "priority" in rpt.keys() else "normal",
                    f"Report {rid} -> {action}",
                )
            return self._send_json({"ok": True, "action": action})

        # Moderator/Owner: Review Appeal
        m = re.match(r"^/api/admin/appeals/([^/]+)/action$", path)
        if m:
            mod = self._require_moderator()
            if not mod:
                return
            aid = m.group(1)
            decision = (body.get("decision") or "reject").strip().lower()
            note = (body.get("note") or "").strip()[:400]
            if decision not in ("approve", "reject"):
                return self._send_json({"error": "decision must be approve or reject"}, 400)
            new_status = "approved" if decision == "approve" else "rejected"
            with db_tx() as conn:
                apl = conn.execute("SELECT * FROM appeals WHERE id=?", (aid,)).fetchone()
                if not apl:
                    return self._send_json({"error": "Appeal not found"}, 404)
                conn.execute(
                    "UPDATE appeals SET status=?, reviewer_id=?, reviewer_note=?, resolved_at=? WHERE id=?",
                    (new_status, mod["id"], note, now_ts(), aid),
                )
                if new_status == "approved":
                    if apl["target_type"] == "post" and apl["target_id"]:
                        conn.execute("UPDATE posts SET status='active' WHERE id=?", (apl["target_id"],))
                    elif apl["target_type"] == "user" and apl["target_id"]:
                        conn.execute("UPDATE users SET is_banned=0 WHERE id=?", (apl["target_id"],))
                _create_notification(
                    conn,
                    apl["user_id"],
                    mod["id"],
                    "system",
                    f"تم {'قبول' if new_status == 'approved' else 'رفض'} طلب الاستئناف الخاص بك",
                    "appeal",
                    aid,
                )
                _log_mod(conn, mod["id"], mod.get("role") or "moderator", "human_review", f"appeal_{new_status}", apl["target_type"], apl["target_id"], "other", "normal", note or f"Appeal {aid}")
            return self._send_json({"ok": True, "status": new_status})

        # Owner/Admin: Promote or demote a moderator
        if path == "/api/admin/moderators":
            admin = self._require_admin()
            if not admin:
                return
            identifier = (body.get("identifier") or body.get("email") or body.get("username") or "").strip().lower()
            role = (body.get("role") or "moderator").strip().lower()
            if not identifier or role not in ("moderator", "user"):
                return self._send_json({"error": "identifier and role (moderator|user) required"}, 400)
            with db_tx() as conn:
                target = conn.execute(
                    "SELECT id, username, email, role FROM users WHERE LOWER(email)=? OR LOWER(username)=?",
                    (identifier, identifier.lstrip("@")),
                ).fetchone()
                if not target:
                    return self._send_json({"error": "User not found"}, 404)
                if target["role"] in ("owner", "admin"):
                    return self._send_json({"error": "Cannot modify owner/admin role"}, 400)
                conn.execute("UPDATE users SET role=?, updated_at=? WHERE id=?", (role, now_ts(), target["id"]))
                _log_mod(conn, admin["id"], admin.get("role") or "owner", "human_review", f"set_role_{role}", "user", target["id"], "other", "normal", f"{target['username']} -> {role}")
            return self._send_json({"ok": True, "user_id": target["id"], "username": target["username"], "role": role})


        # Send Live Gift (Atomic coin deduction + SSE broadcast)
        m = re.match(r"^/api/live/rooms/([^/]+)/gift$", path)
        if m:
            user = self._require_auth()
            if not user:
                return
            room_id = m.group(1)
            gift_id = (body.get("gift_id") or "").strip()
            with db_tx() as conn:
                room = conn.execute("SELECT * FROM live_rooms WHERE id=? AND status='live'", (room_id,)).fetchone()
                if not room:
                    return self._send_json({"error": "Live room not active"}, 404)
                gift = conn.execute("SELECT * FROM gift_catalog WHERE id=?", (gift_id,)).fetchone()
                if not gift:
                    return self._send_json({"error": "Gift not found"}, 404)
                conn.execute(
                    "INSERT OR IGNORE INTO wallets (user_id, coins_balance, earned_coins, updated_at) VALUES (?, 500, 0, ?)",
                    (user["id"], now_ts()),
                )
                w = conn.execute("SELECT coins_balance FROM wallets WHERE user_id=?", (user["id"],)).fetchone()
                cost = int(gift["coin_cost"])
                if w["coins_balance"] < cost:
                    return self._send_json({"error": "Insufficient virtual coins"}, 400)
                conn.execute("UPDATE wallets SET coins_balance = coins_balance - ?, updated_at=? WHERE user_id=?", (cost, now_ts(), user["id"]))
                conn.execute(
                    "INSERT OR IGNORE INTO wallets (user_id, coins_balance, earned_coins, updated_at) VALUES (?, 500, 0, ?)",
                    (room["host_id"], now_ts()),
                )
                conn.execute("UPDATE wallets SET earned_coins = earned_coins + ?, updated_at=? WHERE user_id=?", (cost, now_ts(), room["host_id"]))
                tid = new_id("gft")
                conn.execute(
                    "INSERT INTO gift_transactions (id, room_id, sender_id, host_id, gift_id, coins_spent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (tid, room_id, user["id"], room["host_id"], gift_id, cost, now_ts()),
                )
                new_bal = conn.execute("SELECT coins_balance FROM wallets WHERE user_id=?", (user["id"],)).fetchone()["coins_balance"]
            evt = {
                "id": tid,
                "sender_username": user["username"],
                "gift_id": gift_id,
                "gift_name": gift["name_ar"],
                "icon": gift["icon"],
                "coin_cost": cost,
            }
            _broadcast_room(room_id, "gift", evt)
            return self._send_json({"transaction": evt, "coins_balance": new_bal}, 201)

        # Record Ad Click
        m = re.match(r"^/api/ads/([^/]+)/click$", path)
        if m:
            aid = m.group(1)
            with db_tx() as conn:
                conn.execute("UPDATE ads SET clicks = clicks + 1 WHERE id=?", (aid,))
            return self._send_json({"ok": True})

        # Admin: Create Sponsored Ad
        if path == "/api/admin/ads":
            admin = self._require_admin()
            if not admin:
                return
            title = (body.get("title") or "").strip()[:120]
            if not title:
                return self._send_json({"error": "Ad title is required"}, 400)
            aid = new_id("ad")
            with db_tx() as conn:
                conn.execute(
                    "INSERT INTO ads (id, title, description, media_url, cta_text, target_url, sponsor_name, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)",
                    (
                        aid,
                        title,
                        (body.get("description") or "").strip()[:300],
                        (body.get("media_url") or "").strip()[:400],
                        (body.get("cta_text") or "اكتشف المزيد").strip()[:40],
                        (body.get("target_url") or "https://tikk.app").strip()[:400],
                        (body.get("sponsor_name") or "Tikk Sponsor").strip()[:80],
                        now_ts(),
                    ),
                )
                row = conn.execute("SELECT * FROM ads WHERE id=?", (aid,)).fetchone()
                return self._send_json({"ad": dict(row)}, 201)

        # Admin: Add / Feature Creator
        if path == "/api/admin/creators":
            admin = self._require_admin()
            if not admin:
                return
            username = (body.get("username") or "").strip().lower()
            email = (body.get("email") or f"{username}@creators.tikk.app").strip().lower()
            display_name = (body.get("display_name") or username).strip()[:40]
            bio = (body.get("bio") or "Verified Creator on Tikk 2").strip()[:200]
            country = (body.get("country") or "IQ").strip().upper()[:4]
            language = (body.get("language") or "ar").strip().lower()[:8]
            password = body.get("password") or "Creator!2026"
            if not USERNAME_RE.match(username):
                return self._send_json({"error": "Invalid username (3-24 chars)"}, 400)
            with db_tx() as conn:
                existing = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
                if existing:
                    conn.execute("UPDATE users SET is_verified=1, display_name=?, bio=?, updated_at=? WHERE id=?", (display_name, bio, now_ts(), existing["id"]))
                    row = conn.execute("SELECT * FROM users WHERE id=?", (existing["id"],)).fetchone()
                    return self._send_json({"creator": _serialize_user(conn, row, admin["id"]), "updated": True})
                uid = new_id("usr")
                ts = now_ts()
                conn.execute(
                    "INSERT INTO users (id, username, email, password_hash, display_name, bio, country, language, role, is_verified, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user', 1, ?, ?)",
                    (uid, username, email, hash_password(password), display_name, bio, country, language, ts, ts),
                )
                conn.execute("INSERT OR IGNORE INTO wallets (user_id, coins_balance, earned_coins, updated_at) VALUES (?, 500, 0, ?)", (uid, ts))
                row = conn.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
                return self._send_json({"creator": _serialize_user(conn, row, admin["id"])}, 201)

        return self._send_json({"error": "Endpoint not found"}, 404)

    def do_PATCH(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/auth/me":
            user = self._require_auth()
            if not user:
                return
            try:
                body = self._read_json()
            except Exception:
                return self._send_json({"error": "Invalid JSON"}, 400)
            fields = []
            params = []
            if "display_name" in body:
                fields.append("display_name=?")
                params.append(str(body["display_name"]).strip()[:40])
            if "bio" in body:
                fields.append("bio=?")
                params.append(str(body["bio"]).strip()[:200])
            if "avatar_url" in body:
                fields.append("avatar_url=?")
                params.append(str(body["avatar_url"]).strip()[:40000])
            if "country" in body:
                fields.append("country=?")
                params.append(str(body["country"]).upper()[:4])
            if "language" in body:
                fields.append("language=?")
                params.append(str(body["language"]).lower()[:8])
            if "is_private" in body:
                fields.append("is_private=?")
                params.append(1 if body["is_private"] else 0)
            if "likes_private" in body:
                fields.append("likes_private=?")
                params.append(1 if body["likes_private"] else 0)
            if "allow_friends_only_default" in body:
                fields.append("allow_friends_only_default=?")
                params.append(1 if body["allow_friends_only_default"] else 0)
            if fields:
                fields.append("updated_at=?")
                params.append(now_ts())
                params.append(user["id"])
                with db_tx() as conn:
                    conn.execute(f"UPDATE users SET {', '.join(fields)} WHERE id=?", params)
                    row = conn.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
                    return self._send_json({"user": _serialize_user(conn, row, user["id"])})
            return self._send_json({"ok": True})
        m = re.match(r"^/api/posts/([^/]+)/privacy$", parsed.path)
        if m:
            user = self._require_auth()
            if not user:
                return
            pid = m.group(1)
            try:
                body = self._read_json()
            except Exception:
                return self._send_json({"error": "Invalid JSON"}, 400)
            new_priv = str(body.get("privacy") or "").strip().lower()
            if new_priv not in ("public", "friends", "private"):
                return self._send_json({"error": "Invalid privacy"}, 400)
            with db_tx() as conn:
                post = conn.execute("SELECT user_id FROM posts WHERE id=?", (pid,)).fetchone()
                if not post:
                    return self._send_json({"error": "Post not found"}, 404)
                if post["user_id"] != user["id"] and user.get("role") not in ("owner", "admin"):
                    return self._send_json({"error": "Forbidden"}, 403)
                conn.execute("UPDATE posts SET privacy=? WHERE id=?", (new_priv, pid))
                row = conn.execute(
                    """
                    SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
                           u.avatar_url AS author_avatar_url, u.is_verified AS author_is_verified,
                           u.is_private AS author_is_private
                    FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id=?
                    """,
                    (pid,),
                ).fetchone()
                return self._send_json({"post": _serialize_post(conn, row, user["id"])})
        return self._send_json({"error": "Not found"}, 404)

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        # Google Play mandatory account & data deletion endpoint
        if parsed.path == "/api/auth/me":
            user = self._require_auth()
            if not user:
                return
            with db_tx() as conn:
                conn.execute("DELETE FROM users WHERE id=?", (user["id"],))
            return self._send_json({"deleted": True, "message": "Account and all associated data permanently deleted."})

        # Admin: Delete Ad
        m = re.match(r"^/api/admin/ads/([^/]+)$", parsed.path)
        if m:
            admin = self._require_admin()
            if not admin:
                return
            with db_tx() as conn:
                conn.execute("DELETE FROM ads WHERE id=?", (m.group(1),))
            return self._send_json({"deleted": True})

        # Delete own comment (deleting a root comment also removes its threaded replies via FK cascade)
        m = re.match(r"^/api/comments/([^/]+)$", parsed.path)
        if m:
            user = self._require_auth()
            if not user:
                return
            comment_id = m.group(1)
            with db_tx() as conn:
                comment = conn.execute(
                    "SELECT id, user_id, post_id FROM comments WHERE id=?",
                    (comment_id,),
                ).fetchone()
                if not comment:
                    return self._send_json({"error": "Comment not found"}, 404)
                if comment["user_id"] != user["id"]:
                    return self._send_json({"error": "يمكنك حذف تعليقاتك فقط", "code": "FORBIDDEN"}, 403)
                post_id = comment["post_id"]
                conn.execute("DELETE FROM comments WHERE id=?", (comment_id,))
                count = conn.execute(
                    "SELECT COUNT(*) AS c FROM comments WHERE post_id=?",
                    (post_id,),
                ).fetchone()["c"]
            return self._send_json({"deleted": True, "comment_id": comment_id, "comments_count": count})

        # Delete one of the authenticated user's inbox notifications.
        m = re.match(r"^/api/notifications/([^/]+)$", parsed.path)
        if m:
            user = self._require_auth()
            if not user:
                return
            notification_id = m.group(1)
            with db_tx() as conn:
                cur = conn.execute(
                    "DELETE FROM notifications WHERE id=? AND user_id=?",
                    (notification_id, user["id"]),
                )
                if cur.rowcount == 0:
                    return self._send_json({"error": "Notification not found"}, 404)
            return self._send_json({"deleted": True, "notification_id": notification_id})

        # Delete own post
        m = re.match(r"^/api/posts/([^/]+)$", parsed.path)
        if m:
            user = self._require_auth()
            if not user:
                return
            pid = m.group(1)
            with db_tx() as conn:
                post = conn.execute("SELECT user_id FROM posts WHERE id=?", (pid,)).fetchone()
                if not post:
                    return self._send_json({"error": "Post not found"}, 404)
                if post["user_id"] != user["id"] and user["role"] not in ("admin", "owner"):
                    return self._send_json({"error": "Forbidden"}, 403)
                conn.execute("DELETE FROM posts WHERE id=?", (pid,))
            return self._send_json({"deleted": True})
        return self._send_json({"error": "Not found"}, 404)


def run_server():
    init_db()
    ensure_wallets_and_gifts()
    ensure_starter_content()
    httpd = ThreadingHTTPServer((HOST, PORT), TikkHandler)
    print(f"Tikk 2 Server running at http://{HOST}:{PORT}")
    print(f"Admin Dashboard: http://{HOST}:{PORT}/admin")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    run_server()
