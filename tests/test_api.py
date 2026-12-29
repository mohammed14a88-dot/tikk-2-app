import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 18089
BASE = f"http://127.0.0.1:{PORT}"


def req(path, method="GET", body=None, token=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    r = urllib.request.Request(f"{BASE}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8"))


def run_tests():
    with tempfile.TemporaryDirectory() as tmp:
        env = os.environ.copy()
        env["TIKK_PORT"] = str(PORT)
        env["TIKK_DB_PATH"] = str(Path(tmp) / "test_tikk.db")
        env["TIKK_ADMIN_EMAIL"] = "admin@tikk.app"
        env["TIKK_ADMIN_PASSWORD"] = "TestAdmin123!"

        proc = subprocess.Popen([sys.executable, "-m", "backend.server"], cwd=str(ROOT), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            # Wait for server boot
            for _ in range(30):
                try:
                    st, health = req("/api/health")
                    if st == 200:
                        break
                except Exception:
                    time.sleep(0.15)
            else:
                raise RuntimeError("Server failed to start")

            assert health["status"] == "ok", f"Bad health: {health}"

            # 1. Starter global feed
            st, feed = req("/api/feed")
            assert st == 200 and len(feed["items"]) >= 3, f"Feed missing starter items: {feed}"

            # 2. Register user A and user B
            st, ua = req("/api/auth/register", "POST", {"email": "ali@example.com", "username": "ali_iq", "password": "password123", "language": "ar", "country": "IQ"})
            assert st == 201 and ua["user"]["username"] == "ali_iq", ua
            tok_a, id_a = ua["token"], ua["user"]["id"]

            # Unique username enforcement
            st, dup = req("/api/auth/register", "POST", {"email": "ali2@example.com", "username": "ali_iq", "password": "password123"})
            assert st == 409, f"Expected 409 duplicate username, got {st}"

            st, ub = req("/api/auth/register", "POST", {"email": "sara@example.com", "username": "sara_ku", "password": "password123", "language": "ku", "country": "IQ"})
            assert st == 201, ub
            tok_b, id_b = ub["token"], ub["user"]["id"]

            # 3. Upload media + create posts (public & friends-only)
            st, up = req("/api/upload", "POST", {"filename": "test.jpg", "data_base64": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q=="}, tok_a)
            assert st == 201 and up["url"].startswith("/uploads/"), up

            st, p_pub = req("/api/posts", "POST", {"media_url": up["url"], "media_type": "image", "caption": "مرحبا من بغداد #بغداد", "hashtags": "#بغداد,#Tikk", "privacy": "public", "country": "IQ", "language": "ar", "category": "travel"}, tok_a)
            assert st == 201, p_pub
            pid_pub = p_pub["post"]["id"]

            st, p_friends = req("/api/posts", "POST", {"media_url": up["url"], "media_type": "image", "caption": "Friends only post", "privacy": "friends"}, tok_a)
            assert st == 201, p_friends
            pid_friends = p_friends["post"]["id"]

            # Friends-only should be hidden from B before mutual follow
            st, fb = req("/api/feed?limit=50", "GET", token=tok_b)
            assert all(x["id"] != pid_friends for x in fb["items"]), "Friends-only post leaked!"

            # Mutual follow unlocks friends-only
            st, _ = req(f"/api/users/{id_b}/follow", "POST", {}, tok_a)
            assert st == 200
            st, _ = req(f"/api/users/{id_a}/follow", "POST", {}, tok_b)
            assert st == 200
            st, fb2 = req("/api/feed?limit=50", "GET", token=tok_b)
            assert any(x["id"] == pid_friends for x in fb2["items"]), "Friends-only post should be visible after mutual follow"

            # 4. Like, Comment, Bookmark, View
            st, lk = req(f"/api/posts/{pid_pub}/like", "POST", {}, tok_b)
            assert st == 200 and lk["liked"] is True and lk["likes_count"] == 1
            st, cmt = req(f"/api/posts/{pid_pub}/comments", "POST", {"content": "رائع جداً!"}, tok_b)
            assert st == 201 and cmt["comments_count"] == 1
            st, bm = req(f"/api/posts/{pid_pub}/bookmark", "POST", {}, tok_b)
            assert st == 200 and bm["bookmarked"] is True
            st, vw = req(f"/api/posts/{pid_pub}/view", "POST", {})
            assert st == 200 and vw["views_count"] == 1

            # 5. Notifications & Direct Messages
            st, ntf = req("/api/notifications", "GET", token=tok_a)
            assert st == 200 and len(ntf["items"]) >= 2, ntf
            st, dm = req("/api/messages", "POST", {"recipient_id": id_a, "content": "سلام علي!"}, tok_b)
            assert st == 201
            st, dml = req(f"/api/messages/{id_b}", "GET", token=tok_a)
            assert st == 200 and len(dml["items"]) == 1

            # 6. Live Streaming (create, join, comment, ban, end)
            st, lr = req("/api/live/rooms", "POST", {"title": "بث مباشر تجريبي"}, tok_a)
            assert st == 201
            rid = lr["room"]["id"]
            st, jn = req(f"/api/live/rooms/{rid}/join", "POST", {}, tok_b)
            assert st == 200 and jn["viewer_count"] == 2
            st, lc = req(f"/api/live/rooms/{rid}/comments", "POST", {"content": "منور البث!"}, tok_b)
            assert st == 201
            st, bn = req(f"/api/live/rooms/{rid}/ban", "POST", {"user_id": id_b}, tok_a)
            assert st == 200
            st, lc_denied = req(f"/api/live/rooms/{rid}/comments", "POST", {"content": "blocked"}, tok_b)
            assert st == 403, f"Expected 403 after live ban, got {lc_denied}"
            st, ed = req(f"/api/live/rooms/{rid}/end", "POST", {}, tok_a)
            assert st == 200 and ed["status"] == "ended"

            # 7. Report & Admin moderation
            st, rpt = req("/api/reports", "POST", {"target_type": "post", "target_id": pid_pub, "reason": "spam"}, tok_b)
            assert st == 201
            st, adm = req("/api/auth/login", "POST", {"email": "admin@tikk.app", "password": "TestAdmin123!"})
            assert st == 200 and adm["user"]["role"] == "admin"
            tok_adm = adm["token"]
            st, ov = req("/api/admin/overview", "GET", token=tok_adm)
            assert st == 200 and ov["stats"]["open_reports"] == 1
            st, act = req(f"/api/admin/reports/{rpt['id']}/action", "POST", {"action": "hide_post"}, tok_adm)
            assert st == 200

            # 8. Account deletion (Google Play requirement)
            st, dlt = req("/api/auth/me", "DELETE", token=tok_b)
            assert st == 200 and dlt["deleted"] is True
            st, me_after = req("/api/auth/me", "GET", token=tok_b)
            assert st == 401


            # 9. Tikk 2: Live Gifts, Wallet, Ads Manager & Creators Manager
            st, gifts = req("/api/gifts")
            assert st == 200 and len(gifts["items"]) >= 6, gifts
            st, wal = req("/api/wallet", "GET", token=tok_a)
            assert st == 200 and wal["wallet"]["coins_balance"] == 500, wal
            st, lr2 = req("/api/live/rooms", "POST", {"title": "بث هدايا Tikk 2"}, tok_a)
            rid2 = lr2["room"]["id"]
            st, gf = req(f"/api/live/rooms/{rid2}/gift", "POST", {"gift_id": "gift_rocket"}, tok_a)
            assert st == 201 and gf["coins_balance"] == 0, gf
            st, ad = req("/api/admin/ads", "POST", {"title": "إعلان Tikk 2", "sponsor_name": "Tikk"}, tok_adm)
            assert st == 201, ad
            st, ads_pub = req("/api/ads")
            assert st == 200 and len(ads_pub["items"]) >= 1
            st, clk = req(f"/api/ads/{ad['ad']['id']}/click", "POST", {})
            assert st == 200
            st, cr = req("/api/admin/creators", "POST", {"username": "zayd_creator", "display_name": "Zayd Creator"}, tok_adm)
            assert st == 201 and cr["creator"]["is_verified"] is True, cr
            st, crs = req("/api/creators")
            assert st == 200 and any(u["username"] == "zayd_creator" for u in crs["items"])
            st, yt_bad = req("/api/admin/youtube-embed", "POST", {"url": "https://example.com/not-yt"}, tok_adm)
            assert st == 400, yt_bad
            st, yt_ok = req("/api/admin/youtube-embed", "POST", {"url": "https://www.youtube.com/shorts/dQw4w9WgXcQ", "caption": "Official Embed Test", "country": "IQ", "language": "ar"}, tok_adm)
            assert st == 201 and yt_ok["post"]["source_type"] == "youtube_embed", yt_ok
            print("ALL 9 TIKK 2 END-TO-END TEST SUITES + YOUTUBE EMBED PASSED!")

        finally:
            proc.terminate()
            proc.wait(timeout=5)


if __name__ == "__main__":
    run_tests()
