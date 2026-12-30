import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Optional

from .config import SECRET_KEY, TOKEN_TTL_SECONDS


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, salt, hex_digest = stored_hash.split("$", 2)
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
        return hmac.compare_digest(dk.hex(), hex_digest)
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padding = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode(text + padding)


def create_token(user_id: str, username: str, role: str = "user") -> str:
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": user_id,
                "username": username,
                "role": role,
                "iat": int(time.time()),
                "exp": int(time.time()) + TOKEN_TTL_SECONDS,
            },
            separators=(",", ":"),
        ).encode()
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64url_encode(sig)}"


def verify_token(token: str) -> Optional[dict]:
    if not token or token.count(".") != 2:
        return None
    header_b64, payload_b64, sig_b64 = token.split(".")
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = _b64url_encode(
        hmac.new(SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig_b64, expected_sig):
        return None
    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def verify_oauth_placeholder_note(provider: str) -> dict:
    """Returns truthful configuration status for Google/Facebook OAuth."""
    if provider == "google":
        configured = bool(os.environ.get("GOOGLE_CLIENT_ID"))
        return {
            "provider": "google",
            "configured": configured,
            "required_env": ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
            "message": "Google OAuth ready" if configured else "Google OAuth requires GOOGLE_CLIENT_ID in .env",
        }
    if provider == "facebook":
        configured = bool(os.environ.get("FACEBOOK_APP_ID") and os.environ.get("FACEBOOK_APP_SECRET"))
        return {
            "provider": "facebook",
            "configured": configured,
            "required_env": ["FACEBOOK_APP_ID", "FACEBOOK_APP_SECRET"],
            "message": "Facebook OAuth ready" if configured else "Facebook OAuth requires FACEBOOK_APP_ID and FACEBOOK_APP_SECRET in .env",
        }
    return {"provider": provider, "configured": False, "message": "Unsupported provider"}


def verify_google_credential(credential: str, client_id: str) -> dict:
    """Verify a Google Identity Services ID token against Google's tokeninfo endpoint."""
    import urllib.parse
    import urllib.request

    if not credential or not client_id:
        raise ValueError("Google sign-in is not configured")
    url = "https://oauth2.googleapis.com/tokeninfo?" + urllib.parse.urlencode({"id_token": credential})
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            claims = json.loads(response.read().decode("utf-8"))
    except Exception as exc:
        raise ValueError("Google could not verify this sign-in. Please try again.") from exc
    if claims.get("aud") != client_id:
        raise ValueError("Google sign-in client ID does not match this application")
    if claims.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise ValueError("Invalid Google token issuer")
    try:
        if int(claims.get("exp", "0")) <= int(time.time()):
            raise ValueError("Google sign-in token has expired")
    except (TypeError, ValueError):
        raise ValueError("Invalid Google sign-in token expiry")
    if str(claims.get("email_verified", "")).lower() != "true":
        raise ValueError("A verified Google email address is required")
    if not claims.get("sub") or not claims.get("email"):
        raise ValueError("Google did not return a verified account")
    return claims
