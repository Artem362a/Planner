"""Tests for /auth/* endpoints."""
from __future__ import annotations

import pytest

class TestRegister:
    def test_register_returns_token(self, client):
        r = client.post(
            "/auth/register",
            json={"email": "new@test.com", "username": "new", "password": "pass1234"},
        )
        assert r.status_code == 200
        body = r.json()
        assert "access_token" in body
        assert body["token_type"] == "bearer"

    def test_register_creates_default_categories(self, client, db):
        from db import TaskCategory, User
        client.post(
            "/auth/register",
            json={"email": "cat@test.com", "username": "cat", "password": "pass1234"},
        )
        user = db.query(User).filter(User.email == "cat@test.com").first()
        assert user is not None
        cats = db.query(TaskCategory).filter(TaskCategory.user_id == user.id).count()
        assert cats > 0

    def test_register_gives_words_only_to_university(self, client, db):
        from db import TaskCategory, User
        client.post(
            "/auth/register",
            json={"email": "words@test.com", "username": "words", "password": "pass1234"},
        )
        user = db.query(User).filter(User.email == "words@test.com").one()
        rows = db.query(TaskCategory).filter(TaskCategory.user_id == user.id).all()
        assert {row.key: row.keywords for row in rows if row.keywords} == {"university": ["лаба", "конспект"]}
        assert all(row.keywords == [] for row in rows if row.key != "university")

    def test_register_rejects_duplicate_email(self, client, user):
        r = client.post(
            "/auth/register",
            json={"email": user.email, "username": "another", "password": "pass1234"},
        )
        assert r.status_code == 400
        assert "Email" in r.json()["detail"]

    def test_register_rejects_duplicate_username(self, client, user):
        r = client.post(
            "/auth/register",
            json={"email": "x@test.com", "username": user.username, "password": "pass1234"},
        )
        assert r.status_code == 400
        assert "Username" in r.json()["detail"]

    def test_register_rejects_short_password(self, client):
        r = client.post(
            "/auth/register",
            json={"email": "short@test.com", "username": "shorty", "password": "pass12"},
        )
        assert r.status_code == 400

    def test_register_rejects_common_password(self, client):
        r = client.post(
            "/auth/register",
            json={"email": "common@test.com", "username": "commoner", "password": "password123"},
        )
        assert r.status_code == 400

    def test_register_rejects_empty_email(self, client):
        r = client.post(
            "/auth/register",
            json={"email": "   ", "username": "u", "password": "p"},
        )
        assert r.status_code == 400

    def test_register_normalizes_email_to_lowercase(self, client, db):
        from db import User
        client.post(
            "/auth/register",
            json={"email": "UPPER@TEST.COM", "username": "upper", "password": "pass1234"},
        )
        assert db.query(User).filter(User.email == "upper@test.com").first() is not None


class TestLogin:
    def test_login_success(self, client, user):
        r = client.post(
            "/auth/login",
            json={"email": user.email, "password": "password123"},
        )
        assert r.status_code == 200
        assert "access_token" in r.json()

    def test_login_wrong_password(self, client, user):
        r = client.post(
            "/auth/login",
            json={"email": user.email, "password": "wrong"},
        )
        assert r.status_code == 401

    def test_login_unknown_email(self, client):
        r = client.post(
            "/auth/login",
            json={"email": "nobody@test.com", "password": "any"},
        )
        assert r.status_code == 401

    def test_login_creates_session_row(self, client, db, user):
        from db import UserSession
        before = db.query(UserSession).filter(UserSession.user_id == user.id).count()
        client.post("/auth/login", json={"email": user.email, "password": "password123"})
        after = db.query(UserSession).filter(UserSession.user_id == user.id).count()
        assert after == before + 1


class TestMe:
    def test_me_returns_current_user(self, client, user, auth_headers):
        r = client.get("/auth/me", headers=auth_headers)
        assert r.status_code == 200
        body = r.json()
        assert body["email"] == user.email
        assert body["username"] == user.username
        assert body["role"] == "user"

    def test_me_rejects_no_token(self, client):
        r = client.get("/auth/me")
        assert r.status_code in (401, 403)  # HTTPBearer rejects with one of these

    def test_me_rejects_bad_token(self, client):
        r = client.get("/auth/me", headers={"Authorization": "Bearer not.a.real.token"})
        assert r.status_code == 401

    def test_me_rejects_revoked_session(self, client, db, user, auth_headers):
        # Wipe sessions => the bearer token's jti is no longer valid.
        from db import UserSession
        db.query(UserSession).filter(UserSession.user_id == user.id).delete()
        db.commit()
        r = client.get("/auth/me", headers=auth_headers)
        assert r.status_code == 401


class TestPasswordUpdate:
    def test_password_update_success(self, client, user, auth_headers):
        r = client.patch(
            "/auth/password",
            headers=auth_headers,
            json={"current_password": "password123", "new_password": "newpass99"},
        )
        assert r.status_code == 200

        # Old password should no longer work.
        assert client.post(
            "/auth/login",
            json={"email": user.email, "password": "password123"},
        ).status_code == 401

        # New password should work.
        assert client.post(
            "/auth/login",
            json={"email": user.email, "password": "newpass99"},
        ).status_code == 200

    def test_password_update_revokes_other_sessions(self, client, user, other_auth_headers):
        def login():
            r = client.post("/auth/login", json={"email": user.email, "password": "password123"})
            return {"Authorization": f"Bearer {r.json()['access_token']}"}

        other_device, current = login(), login()
        r = client.patch(
            "/auth/password",
            headers=current,
            json={"current_password": "password123", "new_password": "newpass99"},
        )
        assert r.status_code == 200

        assert client.get("/auth/me", headers=other_device).status_code == 401
        assert client.get("/auth/me", headers=current).status_code == 200
        assert client.get("/auth/me", headers=other_auth_headers).status_code == 200

    def test_password_update_wrong_current(self, client, auth_headers):
        r = client.patch(
            "/auth/password",
            headers=auth_headers,
            json={"current_password": "wrong", "new_password": "newpass99"},
        )
        assert r.status_code == 400

    def test_password_update_too_short(self, client, auth_headers):
        r = client.patch(
            "/auth/password",
            headers=auth_headers,
            json={"current_password": "password123", "new_password": "abc"},
        )
        assert r.status_code == 400


class TestProfileUpdate:
    def test_change_username(self, client, auth_headers):
        r = client.patch(
            "/auth/profile",
            headers=auth_headers,
            json={"username": "renamed"},
        )
        assert r.status_code == 200
        assert r.json()["username"] == "renamed"

    def test_change_username_too_short(self, client, auth_headers):
        r = client.patch(
            "/auth/profile",
            headers=auth_headers,
            json={"username": "a"},
        )
        assert r.status_code == 400

    def test_change_username_already_taken(self, client, auth_headers, other_user):
        r = client.patch(
            "/auth/profile",
            headers=auth_headers,
            json={"username": other_user.username},
        )
        assert r.status_code == 400


class TestThemeAndDayStart:
    def test_set_dark_theme(self, client, auth_headers):
        r = client.patch("/auth/theme", headers=auth_headers, json={"theme": "dark"})
        assert r.status_code == 200
        assert r.json()["theme"] == "dark"

    def test_home_settings_change_independently(self, client, auth_headers):
        me = client.get("/auth/me", headers=auth_headers).json()
        assert (me["home_titles_hidden"], me["home_cards_clickable"]) == (False, False)

        r = client.patch(
            "/auth/home-settings", headers=auth_headers, json={"home_titles_hidden": True}
        )
        assert r.status_code == 200
        assert (r.json()["home_titles_hidden"], r.json()["home_cards_clickable"]) == (True, False)

        client.patch(
            "/auth/home-settings", headers=auth_headers, json={"home_cards_clickable": True}
        )
        me = client.get("/auth/me", headers=auth_headers).json()
        assert (me["home_titles_hidden"], me["home_cards_clickable"]) == (True, True)

        assert me["home_tabs_hidden"] is False
        r = client.patch(
            "/auth/home-settings", headers=auth_headers, json={"home_tabs_hidden": True}
        )
        assert r.json()["home_tabs_hidden"] is True

    def test_set_day_start_time(self, client, auth_headers):
        r = client.patch(
            "/auth/day-start",
            headers=auth_headers,
            json={"default_day_start_time": "07:30"},
        )
        assert r.status_code == 200
        assert r.json()["default_day_start_time"] == "07:30"

    def test_set_day_start_bad_format(self, client, auth_headers):
        r = client.patch(
            "/auth/day-start",
            headers=auth_headers,
            json={"default_day_start_time": "bad"},
        )
        assert r.status_code == 400


class TestVerifyEmail:
    def test_verify_email_with_valid_token(self, client, db):
        from db import User
        from auth import hash_password
        u = User(
            email="unv@test.com",
            username="unv",
            password_hash=hash_password("x"),
            email_verified=False,
            verification_token="tok123",
        )
        db.add(u)
        db.commit()

        r = client.get("/auth/verify-email", params={"token": "tok123"})
        assert r.status_code == 200

        db.refresh(u)
        assert u.email_verified is True
        assert u.verification_token is None

    def test_verify_email_bad_token(self, client):
        r = client.get("/auth/verify-email", params={"token": "nope"})
        assert r.status_code == 400


class TestSessions:
    def test_list_sessions_marks_current(self, client, auth_headers):
        r = client.get("/auth/sessions", headers=auth_headers)
        assert r.status_code == 200
        sessions = r.json()
        assert len(sessions) == 1
        assert sessions[0]["is_current"] is True

    def test_revoke_other_sessions_keeps_current(self, client, db, user, auth_headers):
        from db import UserSession
        db.add(UserSession(user_id=user.id, jti="extra-jti"))
        db.commit()
        assert db.query(UserSession).filter(UserSession.user_id == user.id).count() == 2

        r = client.delete("/auth/sessions", headers=auth_headers)
        assert r.status_code == 200

        remaining = db.query(UserSession).filter(UserSession.user_id == user.id).count()
        assert remaining == 1  # Current session not deleted.


class TestAccountDelete:
    @pytest.mark.parametrize("related_type", ["note", "reminder", "telegram"])
    def test_delete_account_with_related_data(
        self, client, db, user, other_user, auth_headers, related_type
    ):
        from datetime import date, datetime
        from db import DayNote, Reminder, TelegramLink, User

        uid, other_uid = user.id, other_user.id
        model, values = {
            "note": (DayNote, {"day": date.today(), "text": "saved note"}),
            "reminder": (Reminder, {"text": "manual reminder", "remind_at": datetime.now()}),
            "telegram": (TelegramLink, {}),
        }[related_type]
        db.add_all([model(user_id=uid, **values), model(user_id=other_uid, **values)])
        db.commit()

        r = client.request("DELETE", "/auth/account", headers=auth_headers, json={"password": "password123"})
        assert r.status_code == 200
        assert db.query(User).filter(User.id == uid).count() == 0
        assert db.query(model).filter(model.user_id == uid).count() == 0
        assert db.query(model).filter(model.user_id == other_uid).count() == 1

    def test_delete_account_wipes_user_data(self, client, db, user, auth_headers):
        from db import DayTask, User
        from datetime import date

        # Capture id now — the ORM instance becomes stale after the DELETE.
        uid = user.id

        db.add(DayTask(user_id=uid, day=date.today(), title="t", priority="medium", status=0, order_index=0))
        db.commit()

        r = client.request(
            "DELETE",
            "/auth/account",
            headers=auth_headers,
            json={"password": "password123"},
        )
        assert r.status_code == 200
        assert db.query(User).filter(User.id == uid).first() is None
        assert db.query(DayTask).filter(DayTask.user_id == uid).count() == 0

    def test_delete_account_wrong_password(self, client, auth_headers):
        r = client.request(
            "DELETE",
            "/auth/account",
            headers=auth_headers,
            json={"password": "wrong"},
        )
        assert r.status_code == 400


    @pytest.mark.parametrize("password, status, kept", [("password123", 200, False), ("wrong", 400, True)])
    def test_avatar_file_goes_with_the_account(
        self, client, auth_headers, tmp_path, monkeypatch, password, status, kept
    ):
        from routers import auth_routes

        monkeypatch.setattr(auth_routes, "AVATAR_UPLOAD_DIR", tmp_path)
        files = {"file": ("avatar.png", b"private photo", "image/png")}
        assert client.post("/auth/avatar", headers=auth_headers, files=files).status_code == 200

        r = client.request("DELETE", "/auth/account", headers=auth_headers, json={"password": password})
        assert r.status_code == status
        assert bool(list(tmp_path.iterdir())) is kept

    def test_undeletable_avatar_does_not_fail_account_deletion(
        self, client, db, user, auth_headers, tmp_path, monkeypatch
    ):
        from db import User
        from routers import auth_routes

        monkeypatch.setattr(auth_routes, "AVATAR_UPLOAD_DIR", tmp_path)
        uid = user.id
        user.avatar = f"/uploads/avatars/user_{uid}_{'a' * 32}.png"
        db.commit()
        # A directory in place of the file makes unlink fail on every platform.
        (tmp_path / f"user_{uid}_{'a' * 32}.png").mkdir()

        r = client.request("DELETE", "/auth/account", headers=auth_headers, json={"password": "password123"})
        assert r.status_code == 200
        assert db.query(User).filter(User.id == uid).count() == 0


class TestAvatarUpload:
    def test_profile_rejects_foreign_uploaded_avatar(self, client, auth_headers, other_user):
        r = client.patch("/auth/profile", headers=auth_headers, json={
            "username": "alice", "avatar": f"/uploads/avatars/user_{other_user.id}_{'a' * 32}.png",
        })
        assert r.status_code == 400

    def test_upload_never_deletes_foreign_avatar_from_legacy_profile(
        self, client, db, user, other_user, auth_headers, tmp_path, monkeypatch
    ):
        from routers import auth_routes

        monkeypatch.setattr(auth_routes, "AVATAR_UPLOAD_DIR", tmp_path)
        filename = f"user_{other_user.id}_{'a' * 32}.png"
        foreign_path = tmp_path / filename
        foreign_path.write_bytes(b"other user's avatar")
        user.avatar = f"/uploads/avatars/{filename}"
        db.commit()

        r = client.post("/auth/avatar", headers=auth_headers, files={"file": ("avatar.png", b"new avatar", "image/png")})
        assert r.status_code == 200
        assert foreign_path.read_bytes() == b"other user's avatar"
        assert r.json()["avatar"] != f"/uploads/avatars/{filename}"

    def test_replacing_own_avatar_removes_old_file(self, client, auth_headers, tmp_path, monkeypatch):
        from pathlib import Path
        from routers import auth_routes

        monkeypatch.setattr(auth_routes, "AVATAR_UPLOAD_DIR", tmp_path)
        files = {"file": ("avatar.png", b"new avatar", "image/png")}
        first = client.post("/auth/avatar", headers=auth_headers, files=files)
        assert first.status_code == 200
        old_path = tmp_path / Path(first.json()["avatar"]).name
        assert old_path.exists()
        assert client.patch("/auth/profile", headers=auth_headers, json={
            "username": "alice", "avatar": first.json()["avatar"],
        }).status_code == 200
        second = client.post("/auth/avatar", headers=auth_headers, files=files)
        assert second.status_code == 200
        assert not old_path.exists()
        assert (tmp_path / Path(second.json()["avatar"]).name).exists()

    def test_upload_valid_image(self, client, auth_headers):
        from routers.auth_routes import AVATAR_UPLOAD_DIR
        from pathlib import Path

        r = client.post(
            "/auth/avatar",
            headers=auth_headers,
            files={"file": ("avatar.png", b"\x89PNG\r\n\x1a\n", "image/png")},
        )
        assert r.status_code == 200
        avatar = r.json()["avatar"]
        assert avatar.startswith("/uploads/avatars/")

        # The upload writes a real file to disk (outside the DB rollback), so
        # clean it up to keep the uploads dir tidy between test runs.
        (AVATAR_UPLOAD_DIR / Path(avatar).name).unlink(missing_ok=True)

    def test_upload_rejects_non_image(self, client, auth_headers):
        r = client.post(
            "/auth/avatar",
            headers=auth_headers,
            files={"file": ("notes.txt", b"plain text", "text/plain")},
        )
        assert r.status_code == 400

    def test_upload_rejects_too_large(self, client, auth_headers):
        oversized = b"\x00" * (2 * 1024 * 1024 + 1)  # just over the 2 MB limit
        r = client.post(
            "/auth/avatar",
            headers=auth_headers,
            files={"file": ("big.png", oversized, "image/png")},
        )
        assert r.status_code == 400


class TestExport:
    def test_export_includes_own_data(self, client, db, user, auth_headers):
        from db import DayTask
        from datetime import date

        db.add(DayTask(user_id=user.id, day=date.today(), title="exported task", priority="medium", status=0, order_index=0))
        db.commit()

        r = client.get("/auth/export", headers=auth_headers)
        assert r.status_code == 200
        payload = r.json()
        assert payload["user"]["email"] == user.email
        assert "day_tasks" in payload
        assert any(t["title"] == "exported task" for t in payload["day_tasks"])

    def test_export_includes_category_words(self, client, db, user, auth_headers):
        from db import TaskCategory

        db.add(TaskCategory(user_id=user.id, key="university", title="Учёба", keywords=["ТЗИ"]))
        db.commit()

        payload = client.get("/auth/export", headers=auth_headers).json()
        assert [c["keywords"] for c in payload["categories"]] == [["ТЗИ"]]

    def test_export_excludes_other_users_data(self, client, db, other_user, auth_headers):
        from db import DayTask
        from datetime import date

        db.add(DayTask(user_id=other_user.id, day=date.today(), title="secret", priority="medium", status=0, order_index=0))
        db.commit()

        payload = client.get("/auth/export", headers=auth_headers).json()
        assert all(t["title"] != "secret" for t in payload["day_tasks"])

    def test_export_requires_auth(self, client):
        assert client.get("/auth/export").status_code in (401, 403)


class TestRevokeSingleSession:
    def test_revoke_session_by_id(self, client, db, user, auth_headers):
        from db import UserSession

        extra = UserSession(user_id=user.id, jti="other-device-jti")
        db.add(extra)
        db.commit()
        db.refresh(extra)

        r = client.delete(f"/auth/sessions/{extra.id}", headers=auth_headers)
        assert r.status_code == 200
        assert db.query(UserSession).filter(UserSession.id == extra.id).first() is None

    def test_revoke_session_404_for_other_user(self, client, db, other_user, auth_headers):
        from db import UserSession

        row = UserSession(user_id=other_user.id, jti="their-jti")
        db.add(row)
        db.commit()
        db.refresh(row)

        r = client.delete(f"/auth/sessions/{row.id}", headers=auth_headers)
        assert r.status_code == 404


class TestUnverifiablePasswords:
    """Passwords the hasher refuses to check count as wrong ones."""

    BAD = pytest.mark.parametrize("bad", ["a1B2c" * 1000, "pass\x00word123"], ids=["overlong", "nul"])

    @BAD
    def test_login(self, client, user, bad):
        r = client.post("/auth/login", json={"email": user.email, "password": bad})
        assert r.status_code == 401

    @BAD
    def test_password_update(self, client, auth_headers, bad):
        r = client.patch("/auth/password", headers=auth_headers,
                         json={"current_password": bad, "new_password": "newpass99"})
        assert r.status_code == 400

    @BAD
    def test_account_delete(self, client, auth_headers, bad):
        r = client.request("DELETE", "/auth/account", headers=auth_headers, json={"password": bad})
        assert r.status_code == 400

    def test_new_password_with_nul(self, client, auth_headers):
        r = client.patch("/auth/password", headers=auth_headers,
                         json={"current_password": "password123", "new_password": "pass\x00word123"})
        assert r.status_code == 400

    def test_register_with_nul(self, client):
        r = client.post("/auth/register",
                        json={"email": "n@test.com", "username": "nul", "password": "pass\x00word123"})
        assert r.status_code == 400


class TestPasswordPolicy:
    def test_accepts_reasonable_passwords(self):
        from auth import validate_password_strength
        for good in ["pass1234", "newpass99", "tanya-cat-2019", "Zima2026!",
                     "correcthorsebattery"]:
            assert validate_password_strength(good) is None, good

    def test_rejects_junk_passwords(self):
        from auth import validate_password_strength
        for bad in ["short", "123412341234", "12345678", "aaaaaaaa", "aabbccdd",
                    "qwertyui", "abcdefgh", "password123", "x" * 129]:
            assert validate_password_strength(bad) is not None, bad
