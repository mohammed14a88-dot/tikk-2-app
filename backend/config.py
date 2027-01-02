import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("TIKK_DATA_DIR", str(BASE_DIR / "data")))
UPLOADS_DIR = Path(os.environ.get("TIKK_UPLOADS_DIR", str(DATA_DIR / "uploads")))
DB_PATH = Path(os.environ.get("TIKK_DB_PATH", str(DATA_DIR / "tikk.db")))

HOST = os.environ.get("TIKK_HOST", "0.0.0.0")
PORT = int(os.environ.get("TIKK_PORT", "8080"))
SECRET_KEY = os.environ.get("TIKK_SECRET_KEY", "tikk-dev-secret-change-in-production-2026")
ADMIN_EMAIL = os.environ.get("TIKK_ADMIN_EMAIL", "admin@tikk.app").lower()
ADMIN_PASSWORD = os.environ.get("TIKK_ADMIN_PASSWORD", "TikkAdmin!2026")

# Optional third-party API keys (never required for local run)
PEXELS_API_KEY = os.environ.get("PEXELS_API_KEY", "")
PIXABAY_API_KEY = os.environ.get("PIXABAY_API_KEY", "")
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "")
PUBLIC_BASE_URL = os.environ.get("TIKK_PUBLIC_BASE_URL", os.environ.get("RENDER_EXTERNAL_URL", "https://tikk-2-app.onrender.com")).rstrip("/")
FACEBOOK_APP_ID = os.environ.get("FACEBOOK_APP_ID", "")
FACEBOOK_APP_SECRET = os.environ.get("FACEBOOK_APP_SECRET", "")
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")

# CDN / Object Storage (production hooks)
CDN_BASE_URL = os.environ.get("TIKK_CDN_BASE_URL", "/uploads")

# Upload limits
MAX_UPLOAD_BYTES = int(os.environ.get("TIKK_MAX_UPLOAD_MB", "50")) * 1024 * 1024
ALLOWED_MEDIA_EXTS = {".mp4", ".webm", ".mov", ".jpg", ".jpeg", ".png", ".webp", ".gif"}

TOKEN_TTL_SECONDS = 60 * 60 * 24 * 14  # 14 days

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH.parent.mkdir(parents=True, exist_ok=True)
