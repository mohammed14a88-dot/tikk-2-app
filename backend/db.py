import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager

from .auth import hash_password
from .config import ADMIN_EMAIL, ADMIN_PASSWORD, DB_PATH

_local = threading.local()


def get_conn() -> sqlite3.Connection:
    conn = getattr(_local, "conn", None)
    if conn is None:
        conn = sqlite3.connect(str(DB_PATH), timeout=30, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA busy_timeout = 30000;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA synchronous = NORMAL;")
        _local.conn = conn
    return conn


@contextmanager
def db_tx():
    conn = get_conn()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def new_id(prefix: str = "") -> str:
    uid = uuid.uuid4().hex[:16]
    return f"{prefix}_{uid}" if prefix else uid


def now_ts() -> int:
    return int(time.time())


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL COLLATE NOCASE,
    email TEXT UNIQUE NOT NULL COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    bio TEXT DEFAULT '',
    avatar_url TEXT DEFAULT '',
    country TEXT DEFAULT 'IQ',
    language TEXT DEFAULT 'ar',
    is_private INTEGER DEFAULT 0,
    allow_friends_only_default INTEGER DEFAULT 0,
    auth_provider TEXT DEFAULT 'email',
    role TEXT DEFAULT 'user',
    is_verified INTEGER DEFAULT 0,
    is_banned INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK(media_type IN ('video','image')),
    media_url TEXT NOT NULL,
    thumbnail_url TEXT DEFAULT '',
    caption TEXT DEFAULT '',
    hashtags TEXT DEFAULT '',
    music_title TEXT DEFAULT '',
    music_license TEXT DEFAULT 'Licensed / Original',
    privacy TEXT NOT NULL DEFAULT 'public' CHECK(privacy IN ('public','friends','private')),
    country TEXT DEFAULT 'IQ',
    language TEXT DEFAULT 'ar',
    category TEXT DEFAULT 'general',
    duration_sec REAL DEFAULT 0,
    views_count INTEGER DEFAULT 0,
    source_type TEXT DEFAULT 'user',
    source_name TEXT DEFAULT 'Tikk User',
    source_url TEXT DEFAULT '',
    status TEXT DEFAULT 'active' CHECK(status IN ('active','hidden','deleted')),
    created_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS likes (
    user_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, post_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bookmarks (
    user_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, post_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reposts (
    user_id TEXT NOT NULL,
    post_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, post_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    parent_id TEXT DEFAULT NULL,
    reply_to_comment_id TEXT DEFAULT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(parent_id) REFERENCES comments(id) ON DELETE CASCADE,
    FOREIGN KEY(reply_to_comment_id) REFERENCES comments(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS comment_likes (
    user_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, comment_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(comment_id) REFERENCES comments(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS saved_comments (
    user_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, comment_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(comment_id) REFERENCES comments(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS comment_reposts (
    user_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(user_id, comment_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(comment_id) REFERENCES comments(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL,
    following_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(follower_id, following_id),
    FOREIGN KEY(follower_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(following_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS blocks (
    blocker_id TEXT NOT NULL,
    blocked_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(blocker_id, blocked_id),
    FOREIGN KEY(blocker_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(blocked_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT NOT NULL,
    target_type TEXT NOT NULL CHECK(target_type IN ('post','user','live','comment')),
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT DEFAULT '',
    status TEXT DEFAULT 'open' CHECK(status IN ('open','reviewed','actioned','dismissed')),
    created_at INTEGER NOT NULL,
    FOREIGN KEY(reporter_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    actor_id TEXT,
    type TEXT NOT NULL,
    entity_type TEXT DEFAULT '',
    entity_id TEXT DEFAULT '',
    message TEXT NOT NULL,
    is_read INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL,
    recipient_id TEXT NOT NULL,
    content TEXT NOT NULL,
    is_read INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(recipient_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS live_rooms (
    id TEXT PRIMARY KEY,
    host_id TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT DEFAULT 'general',
    language TEXT DEFAULT 'ar',
    country TEXT DEFAULT 'IQ',
    status TEXT DEFAULT 'live' CHECK(status IN ('live','ended')),
    viewer_count INTEGER DEFAULT 1,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    FOREIGN KEY(host_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS live_comments (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(room_id) REFERENCES live_rooms(id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS live_bans (
    room_id TEXT NOT NULL,
    banned_user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(room_id, banned_user_id),
    FOREIGN KEY(room_id) REFERENCES live_rooms(id) ON DELETE CASCADE,
    FOREIGN KEY(banned_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS global_sync_logs (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    items_added INTEGER DEFAULT 0,
    note TEXT DEFAULT '',
    created_at INTEGER NOT NULL
);


CREATE TABLE IF NOT EXISTS wallets (
    user_id TEXT PRIMARY KEY,
    coins_balance INTEGER DEFAULT 500,
    earned_coins INTEGER DEFAULT 0,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS gift_catalog (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL,
    name_en TEXT NOT NULL,
    icon TEXT NOT NULL,
    coin_cost INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gift_transactions (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    host_id TEXT NOT NULL,
    gift_id TEXT NOT NULL,
    coins_spent INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(room_id) REFERENCES live_rooms(id) ON DELETE CASCADE,
    FOREIGN KEY(sender_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ads (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    media_url TEXT DEFAULT '',
    cta_text TEXT DEFAULT 'اكتشف المزيد',
    target_url TEXT DEFAULT 'https://tikk.app',
    sponsor_name TEXT DEFAULT 'Tikk Sponsor',
    status TEXT DEFAULT 'active' CHECK(status IN ('active','paused')),
    impressions INTEGER DEFAULT 0,
    clicks INTEGER DEFAULT 0,
    created_at INTEGER NOT NULL
);


CREATE TABLE IF NOT EXISTS support_tickets (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, category TEXT NOT NULL, subject TEXT NOT NULL,
 message TEXT NOT NULL, status TEXT DEFAULT 'open' CHECK(status IN ('open','in_progress','resolved','closed')),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS appeals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    report_id TEXT DEFAULT '',
    target_type TEXT DEFAULT 'post',
    target_id TEXT DEFAULT '',
    message TEXT NOT NULL,
    status TEXT DEFAULT 'open' CHECK(status IN ('open','approved','rejected')),
    reviewer_id TEXT DEFAULT '',
    reviewer_note TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS device_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE,
    platform TEXT NOT NULL DEFAULT 'android',
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS moderation_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT DEFAULT 'system',
    actor_role TEXT DEFAULT 'auto_ai',
    engine TEXT DEFAULT 'builtin_filter',
    action TEXT NOT NULL,
    target_type TEXT DEFAULT '',
    target_id TEXT DEFAULT '',
    category TEXT DEFAULT 'other',
    severity TEXT DEFAULT 'normal',
    details TEXT DEFAULT '',
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_views ON posts(views_count DESC);
CREATE INDEX IF NOT EXISTS idx_posts_lang_country ON posts(language, country, category);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, recipient_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_live_status ON live_rooms(status, started_at DESC);
"""


def init_db():
    with db_tx() as conn:
        conn.executescript(SCHEMA_SQL)
        # Safe additive migrations for existing databases; existing accounts and comments remain intact.
        comments_cols = {r["name"] for r in conn.execute("PRAGMA table_info(comments)").fetchall()}
        if "parent_id" not in comments_cols:
            conn.execute("ALTER TABLE comments ADD COLUMN parent_id TEXT DEFAULT NULL")
        if "reply_to_comment_id" not in comments_cols:
            conn.execute("ALTER TABLE comments ADD COLUMN reply_to_comment_id TEXT DEFAULT NULL")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_id, created_at ASC)")
        users_cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "likes_private" not in users_cols:
            conn.execute("ALTER TABLE users ADD COLUMN likes_private INTEGER DEFAULT 0")
        reports_cols = {r["name"] for r in conn.execute("PRAGMA table_info(reports)").fetchall()}
        if "category" not in reports_cols:
            conn.execute("ALTER TABLE reports ADD COLUMN category TEXT DEFAULT 'other'")
        if "priority" not in reports_cols:
            conn.execute("ALTER TABLE reports ADD COLUMN priority TEXT DEFAULT 'normal'")
        conn.execute("UPDATE users SET role='owner' WHERE email = ? AND role = 'admin'", (ADMIN_EMAIL,))
        # Ensure built-in admin account exists
        existing_admin = conn.execute("SELECT id FROM users WHERE email = ?", (ADMIN_EMAIL,)).fetchone()
        if not existing_admin:
            ts = now_ts()
            conn.execute(
                """
                INSERT INTO users (id, username, email, password_hash, display_name, bio, country, language, role, is_verified, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "usr_admin",
                    "tikk_admin",
                    ADMIN_EMAIL,
                    hash_password(ADMIN_PASSWORD),
                    "Tikk 2 Official",
                    "Official Tikk moderation & global discovery account.",
                    "IQ",
                    "ar",
                    "owner",
                    1,
                    ts,
                    ts,
                ),
            )

def ensure_wallets_and_gifts():
    with db_tx() as conn:

        # Seed default TikTok-style virtual live gifts (demo/test coins until Play Billing/Stripe connected)
        default_gifts = [
            ("gift_rose", "وردة", "Rose", "🌹", 10),
            ("gift_heart", "قلب متوهج", "Neon Heart", "💖", 25),
            ("gift_fire", "نار", "Fire", "🔥", 50),
            ("gift_star", "نجمة", "Star", "⭐", 100),
            ("gift_crown", "تاج ملكي", "Crown", "👑", 250),
            ("gift_rocket", "صاروخ", "Rocket", "🚀", 500),
        ]
        for gid, na, ne, ico, cost in default_gifts:
            conn.execute(
                "INSERT OR IGNORE INTO gift_catalog (id, name_ar, name_en, icon, coin_cost) VALUES (?, ?, ?, ?, ?)",
                (gid, na, ne, ico, cost),
            )
        # Ensure admin has a wallet
        conn.execute(
            "INSERT OR IGNORE INTO wallets (user_id, coins_balance, earned_coins, updated_at) VALUES ('usr_admin', 5000, 0, ?)",
            (now_ts(),),
        )
