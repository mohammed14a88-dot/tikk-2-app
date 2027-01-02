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
            comment_id = cmt["comment"]["id"]
            st, reply = req(f"/api/posts/{pid_pub}/comments", "POST",
                            {"content": "شكراً لك", "parent_id": comment_id, "reply_to_comment_id": comment_id}, tok_a)
            assert st == 201 and reply["comment"]["parent_id"] == comment_id and reply["comments_count"] == 2
            st, clike = req(f"/api/comments/{comment_id}/like", "POST", {}, tok_a)
            assert st == 200 and clike["liked"] is True and clike["likes_count"] == 1
            st, csave = req(f"/api/comments/{comment_id}/save", "POST", {}, tok_a)
            assert st == 200 and csave["saved"] is True
            st, crepost = req(f"/api/comments/{comment_id}/repost", "POST", {}, tok_a)
            assert st == 200 and crepost["reposted"] is True
            st, cget = req(f"/api/posts/{pid_pub}/comments", "GET", token=tok_a)
            assert st == 200 and cget["comments_count"] == 2
            root_comment = next(x for x in cget["items"] if x["id"] == comment_id)
            reply_comment = next(x for x in cget["items"] if x["id"] == reply["comment"]["id"])
            assert root_comment["liked"] is True and root_comment["saved"] is True and root_comment["reposted"] is True
            assert root_comment["replies_count"] == 1 and reply_comment["reply_to_username"] == "sara_ku"
            # A user cannot delete another user's comment, but can delete their own reply.
            st, denied_delete = req(f"/api/comments/{comment_id}", "DELETE", token=tok_a)
            assert st == 403 and denied_delete.get("code") == "FORBIDDEN", denied_delete
            reply_id = reply_comment["id"]
            st, own_delete = req(f"/api/comments/{reply_id}", "DELETE", token=tok_a)
            assert st == 200 and own_delete["deleted"] is True and own_delete["comments_count"] == 1, own_delete
            st, after_delete = req(f"/api/posts/{pid_pub}/comments", "GET", token=tok_b)
            assert st == 200 and after_delete["comments_count"] == 1
            assert next(x for x in after_delete["items"] if x["id"] == comment_id)["replies_count"] == 0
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
            assert st == 200 and adm["user"]["role"] in ("owner", "admin")
            tok_adm = adm["token"]
            st, ov = req("/api/admin/overview", "GET", token=tok_adm)
            assert st == 200 and ov["stats"]["open_reports"] == 1
            st, crpt = req("/api/reports", "POST", {"target_type": "comment", "target_id": comment_id, "category": "spam_scam", "reason": "spam comment"}, tok_a)
            assert st == 201 and crpt["status"] == "open"
            st, ov2 = req("/api/admin/overview", "GET", token=tok_adm)
            assert st == 200 and ov2["stats"]["open_reports"] == 2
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
            # 10. v7 Automated Safety, Child Protection Priority, Appeals & Moderator RBAC
            st, mstat = req("/api/admin/moderation-status", "GET", token=tok_adm)
            assert st == 200 and mstat["engines"]["builtin_filter"]["enabled"] is True, mstat
            assert mstat["role"] == "owner", mstat

            # Use separate test accounts because critical child-safety violations intentionally suspend the submitting account.
            st, safety_csam_user = req("/api/auth/register", "POST", {"email": "safety-csam@example.com", "username": "safety_csam", "password": "password123"})
            assert st == 201, safety_csam_user
            st, bad_csam = req("/api/posts", "POST", {"media_type": "video", "media_url": "https://example.com/v.mp4", "caption": "csam test link"}, safety_csam_user["token"])
            assert st == 403 and bad_csam.get("code") == "ACCOUNT_BANNED" and bad_csam.get("banned") is True, bad_csam

            st, safety_nude_user = req("/api/auth/register", "POST", {"email": "safety-nude@example.com", "username": "safety_nude", "password": "password123"})
            assert st == 201, safety_nude_user
            st, bad_nude = req("/api/posts", "POST", {"media_type": "video", "media_url": "https://example.com/v.mp4", "caption": "فيديو اباحي جديد"}, safety_nude_user["token"])
            assert st == 403 and bad_nude.get("code") == "ACCOUNT_BANNED" and bad_nude.get("banned") is True and bad_nude.get("severity") == "high", bad_nude

            st, safety_comment_user = req("/api/auth/register", "POST", {"email": "safety-comment@example.com", "username": "safety_comment", "password": "password123"})
            assert st == 201, safety_comment_user
            st, bad_cmt = req(f"/api/posts/{yt_ok['post']['id']}/comments", "POST", {"content": "porn link"}, safety_comment_user["token"])
            assert st == 400 and bad_cmt.get("code") == "POLICY_VIOLATION", bad_cmt

            st, rpt_norm = req("/api/reports", "POST", {"target_type": "post", "target_id": yt_ok["post"]["id"], "category": "spam_scam", "reason": "spam"}, tok_a)
            assert st == 201 and rpt_norm["priority"] == "normal", rpt_norm

            st, rpt_crit = req("/api/reports", "POST", {"target_type": "post", "target_id": yt_ok["post"]["id"], "category": "child_safety", "reason": "risk to child"}, tok_a)
            assert st == 201 and rpt_crit["priority"] == "critical", rpt_crit

            st, ov2 = req("/api/admin/overview", "GET", token=tok_adm)
            assert st == 200 and ov2["stats"]["critical_reports"] >= 1, ov2
            assert ov2["stats"]["auto_blocks"] >= 3, ov2
            assert ov2["reports"][0]["priority"] == "critical", ov2["reports"][0]

            # Hide post then appeal and approve to restore
            st, _ = req(f"/api/admin/reports/{rpt_crit['id']}/action", "POST", {"action": "hide_post"}, tok_adm)
            assert st == 200
            st, apl = req("/api/appeals", "POST", {"target_type": "post", "target_id": yt_ok["post"]["id"], "message": "الفيديو عائلي ومناسب للجميع"}, tok_a)
            assert st == 201 and apl["status"] == "open", apl
            st, apl_res = req(f"/api/admin/appeals/{apl['id']}/action", "POST", {"decision": "approve", "note": "تمت المراجعة"}, tok_adm)
            assert st == 200 and apl_res["status"] == "approved", apl_res

            # Promote user to moderator & verify RBAC
            st, mod_u = req("/api/auth/register", "POST", {"username": "mod_helper", "email": "mod@tikk.app", "password": "Password123!", "display_name": "Mod Helper"})
            assert st == 201, mod_u
            tok_mod = mod_u["token"]
            st, forb = req("/api/admin/overview", "GET", token=tok_mod)
            assert st == 403, forb
            st, prom = req("/api/admin/moderators", "POST", {"identifier": "mod@tikk.app", "role": "moderator"}, tok_adm)
            assert st == 200 and prom["role"] == "moderator", prom
            st, ov_mod = req("/api/admin/overview", "GET", token=tok_mod)
            assert st == 200 and ov_mod["role"] == "moderator", ov_mod
            st, mod_block = req("/api/admin/moderators", "GET", token=tok_mod)
            assert st == 403, mod_block

            print("ALL 10 TIKK 2 (v7) END-TO-END TEST SUITES PASSED!")

        finally:
            proc.terminate()
            stdout_data, stderr_data = proc.communicate(timeout=5)
            if stderr_data:
                print("BACKEND STDERR:\\n" + stderr_data.decode("utf-8", errors="replace"))


if __name__ == "__main__":
    run_tests()
