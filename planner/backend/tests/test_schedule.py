"""SSAU ICS schedule parsing, reconciliation and API behaviour."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from urllib.error import HTTPError, URLError
from urllib.request import Request

import pytest
from sqlalchemy.orm import Session


def _event(
    target_day: date,
    *,
    start: str = "094500",
    end: str = "112000",
    subject: str = "Базы данных",
    location: str = "Лекция / online",
    teacher: str = "Иванов Иван Иванович",
) -> str:
    day = target_day.strftime("%Y%m%d")
    return "\r\n".join(
        [
            "BEGIN:VEVENT",
            f"DTSTART;TZID=Europe/Samara:{day}T{start}",
            f"DTEND;TZID=Europe/Samara:{day}T{end}",
            f"SUMMARY:{subject}",
            f"DESCRIPTION:{teacher}",
            f"LOCATION:{location}",
            "END:VEVENT",
        ]
    )


def _ics(*events: str, prodid: str = "day-plan-tests") -> str:
    return "\r\n".join(
        [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            f"PRODID:{prodid}",
            "X-WR-TIMEZONE:Europe/Samara",
            *events,
            "END:VCALENDAR",
            "",
        ]
    )


def _subscription(db, user, *, subgroup: str = "all"):
    from db import ScheduleSubscription

    row = ScheduleSubscription(
        user_id=user.id,
        feed_url="https://stud.l9labs.ru/bot/ics/test-token",
        subgroup=subgroup,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


class TestScheduleParser:
    def test_utc_is_converted_to_samara_and_task_title_is_compact(self):
        from schedule_sync import parse_ics, task_title_for_event

        text = "\r\n".join(
            [
                "BEGIN:VCALENDAR",
                "VERSION:2.0",
                "X-WR-TIMEZONE:Europe/Samara",
                "BEGIN:VEVENT",
                "DTSTART:20260901T054500Z",
                "DTEND:20260901T072000Z",
                "SUMMARY:📚 Базы данных (1)",
                "DESCRIPTION:Агафонов Антон Александрович",
                "LOCATION:Лекция / online",
                "END:VEVENT",
                "END:VCALENDAR",
            ]
        )

        rows = parse_ics(text)

        assert len(rows) == 1
        assert rows[0].day == date(2026, 9, 1)
        assert rows[0].start_time == time(9, 45)
        assert rows[0].end_time == time(11, 20)
        assert rows[0].subject == "Базы данных"
        assert rows[0].subgroup == "1"
        assert rows[0].lesson_type == "lecture"
        assert task_title_for_event(rows[0]) == "Базы данных · онлайн"

    def test_invalid_or_untrusted_urls_are_rejected(self):
        import pytest

        from schedule_sync import ScheduleSyncError, validate_feed_url

        with pytest.raises(ScheduleSyncError):
            validate_feed_url("http://stud.l9labs.ru/bot/ics")
        with pytest.raises(ScheduleSyncError):
            validate_feed_url("https://stud.l9labs.ru.evil.example/ics")
        with pytest.raises(ScheduleSyncError):
            validate_feed_url("https://stud.l9labs.ru:abc/ics")

    def test_worker_uses_latest_due_samara_slot(self):
        from schedule_sync import SAMARA_TZ
        from schedule_worker import _scheduled_slot

        assert _scheduled_slot(datetime(2026, 9, 1, 7, 30, tzinfo=SAMARA_TZ)) == datetime(2026, 8, 31, 20)
        assert _scheduled_slot(datetime(2026, 9, 1, 8, 0, tzinfo=SAMARA_TZ)) == datetime(2026, 9, 1, 8)
        assert _scheduled_slot(datetime(2026, 9, 1, 20, 0, tzinfo=SAMARA_TZ)) == datetime(2026, 9, 1, 20)


class TestScheduleSync:
    def test_selected_subgroup_creates_ordinary_future_day_tasks(
        self, client, db, user, auth_headers
    ):
        from db import DayTask, ScheduleEvent
        from schedule_sync import sync_subscription

        target = date.today() + timedelta(days=8)
        subscription = _subscription(db, user, subgroup="1")
        text = _ics(
            _event(target, subject="Общая лекция", location="Лекция / online"),
            _event(target, start="113000", end="130500", subject="Базы данных (1)", location="Лабораторная / 3а - 512"),
            _event(target, start="133000", end="150500", subject="Базы данных (2)", location="Практика / 3а-513"),
        )

        result = sync_subscription(db, subscription, ics_text=text)

        tasks = (
            db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.day == target)
            .order_by(DayTask.start_time)
            .all()
        )
        assert result["events"] == 2
        assert [task.title for task in tasks] == [
            "Общая лекция · онлайн",
            "Базы данных · 3а-512",
        ]
        assert all(task.schedule_subscription_id == subscription.id for task in tasks)
        assert db.query(ScheduleEvent).filter(ScheduleEvent.subscription_id == subscription.id).count() == 3

        response = client.get(f"/day/{target.isoformat()}", headers=auth_headers)
        assert response.status_code == 200
        assert [item["schedule_lesson_type"] for item in response.json()] == [
            "lecture",
            "lab",
        ]

    def test_today_and_past_are_never_written_to_day_plan(self, db, user):
        from db import DayTask, ScheduleEvent
        from schedule_sync import sync_subscription

        subscription = _subscription(db, user)
        text = _ics(_event(date.today()), _event(date.today() - timedelta(days=1)))

        sync_subscription(db, subscription, ics_text=text)

        assert db.query(DayTask).filter(DayTask.user_id == user.id).count() == 0
        assert db.query(ScheduleEvent).filter(ScheduleEvent.subscription_id == subscription.id).count() == 2

    def test_changing_subgroup_removes_old_imports_only_on_unprotected_days(self, db, user):
        from db import DayTask
        from schedule_sync import sync_subscription

        target = date.today() + timedelta(days=9)
        subscription = _subscription(db, user, subgroup="all")
        text = _ics(
            _event(target, subject="Общая лекция"),
            _event(target, start="113000", end="130500", subject="Практика (1)", location="Практика / 310"),
            _event(target, start="133000", end="150500", subject="Практика (2)", location="Практика / 311"),
        )
        sync_subscription(db, subscription, ics_text=text)

        subscription.subgroup = "1"
        subscription.last_content_hash = None
        db.commit()
        sync_subscription(db, subscription, ics_text=text)

        titles = [
            row.title
            for row in db.query(DayTask)
            .filter(DayTask.user_id == user.id, DayTask.day == target)
            .order_by(DayTask.start_time)
            .all()
        ]
        assert titles == ["Общая лекция · онлайн", "Практика · 310"]

    def test_manual_edit_freezes_whole_day_and_source_change_notifies(self, client, db, user, auth_headers):
        from db import DayTask, Notification, NotificationRecipient, ScheduleEvent
        from schedule_sync import sync_subscription

        target = date.today() + timedelta(days=10)
        subscription = _subscription(db, user)
        first = _ics(_event(target, location="Лекция / 3а-512"))
        sync_subscription(db, subscription, ics_text=first)
        task = db.query(DayTask).filter(DayTask.user_id == user.id, DayTask.day == target).one()

        response = client.patch(
            f"/day/{target.isoformat()}/tasks/{task.id}",
            headers=auth_headers,
            json={"title": "Пара отменена"},
        )
        assert response.status_code == 200

        second = _ics(_event(target, location="Лекция / 3а-514"), prodid="changed")
        result = sync_subscription(db, subscription, ics_text=second)

        db.expire_all()
        task = db.query(DayTask).filter(DayTask.id == task.id).one()
        event = db.query(ScheduleEvent).filter(ScheduleEvent.subscription_id == subscription.id).one()
        notification = (
            db.query(Notification)
            .filter(Notification.created_by_user_id == user.id, Notification.title == "Расписание изменилось")
            .one()
        )
        assert result["protected_days"] == 1
        assert task.title == "Пара отменена"
        assert event.location == "Лекция / 3а-514"
        assert db.query(NotificationRecipient).filter(
            NotificationRecipient.notification_id == notification.id,
            NotificationRecipient.user_id == user.id,
        ).count() == 1

    def test_deleted_imported_task_does_not_reappear(self, client, db, user, auth_headers):
        from db import DayTask
        from schedule_sync import sync_subscription

        target = date.today() + timedelta(days=12)
        subscription = _subscription(db, user)
        original = _ics(_event(target))
        sync_subscription(db, subscription, ics_text=original)
        task = db.query(DayTask).filter(DayTask.user_id == user.id, DayTask.day == target).one()

        response = client.delete(
            f"/day/{target.isoformat()}/tasks/{task.id}",
            headers=auth_headers,
        )
        assert response.status_code == 200
        sync_subscription(db, subscription, ics_text=_ics(_event(target), prodid="new-revision"))

        assert db.query(DayTask).filter(DayTask.user_id == user.id, DayTask.day == target).count() == 0


class TestScheduleApi:
    def test_settings_are_available_without_ssau_email(self, client, auth_headers):
        response = client.get("/schedule/subscription", headers=auth_headers)

        assert response.status_code == 200
        assert response.json()["connected"] is False
        assert response.json()["auto_sync_times"] == ["08:00", "20:00"]

    @pytest.mark.parametrize("existing", [False, True], ids=["create", "update"])
    @pytest.mark.parametrize("url, message", [
        ("http://stud.l9labs.ru/bot/ics/x", "https://"),
        ("https://example.com/x.ics", "stud.l9labs.ru"),
        # urlparse itself fails on this one, before our own checks.
        ("https://[bad", "недопустимый формат"),
    ])
    def test_bad_link_is_reported_and_changes_nothing(
        self, client, db, user, auth_headers, existing, url, message
    ):
        from db import ScheduleSubscription

        if existing:
            _subscription(db, user)
        response = client.post(
            "/schedule/subscription", headers=auth_headers, json={"feed_url": url, "subgroup": "1"}
        )

        assert response.status_code == 400
        assert message in response.json()["detail"]
        db.expire_all()
        rows = db.query(ScheduleSubscription).filter(ScheduleSubscription.user_id == user.id).all()
        assert [(row.feed_url, row.subgroup) for row in rows] == (
            [("https://stud.l9labs.ru/bot/ics/test-token", "all")] if existing else []
        )

    def test_disconnect_can_keep_imported_tasks(self, client, db, user, auth_headers):
        from db import DayTask, ScheduleSubscription

        target = date.today() + timedelta(days=8)
        subscription = _subscription(db, user)
        subscription_id = subscription.id
        task = DayTask(
            user_id=user.id,
            day=target,
            title="Базы данных · онлайн",
            priority="medium",
            status=0,
            order_index=0,
            schedule_subscription_id=subscription.id,
            schedule_event_key="event-1",
            schedule_lesson_type="lecture",
        )
        db.add(task)
        db.commit()
        task_id = task.id

        response = client.delete("/schedule/subscription", headers=auth_headers)

        assert response.status_code == 200
        db.expire_all()
        kept = db.query(DayTask).filter(DayTask.id == task_id).one()
        assert kept.schedule_subscription_id is None
        assert kept.schedule_event_key is None
        assert db.query(ScheduleSubscription).filter(ScheduleSubscription.id == subscription_id).count() == 0

    def test_disconnect_removes_only_future_unprotected_imports(
        self,
        client,
        db,
        user,
        auth_headers,
    ):
        from db import DaySettings, DayTask

        removable_day = date.today() + timedelta(days=8)
        protected_day = date.today() + timedelta(days=9)
        subscription = _subscription(db, user)
        removable = DayTask(
            user_id=user.id,
            day=removable_day,
            title="Удалить",
            priority="medium",
            status=0,
            order_index=0,
            schedule_subscription_id=subscription.id,
            schedule_event_key="event-remove",
            schedule_lesson_type="lecture",
        )
        protected = DayTask(
            user_id=user.id,
            day=protected_day,
            title="Сохранить изменённый план",
            priority="medium",
            status=0,
            order_index=0,
            schedule_subscription_id=subscription.id,
            schedule_event_key="event-keep",
            schedule_lesson_type="lab",
        )
        today_task = DayTask(
            user_id=user.id,
            day=date.today(),
            title="Сохранить сегодня",
            priority="medium",
            status=0,
            order_index=0,
            schedule_subscription_id=subscription.id,
            schedule_event_key="event-today",
            schedule_lesson_type="practice",
        )
        db.add_all(
            [
                removable,
                protected,
                today_task,
                DaySettings(user_id=user.id, day=protected_day, plan_locked=True),
            ]
        )
        db.commit()
        removable_id = removable.id
        protected_id = protected.id
        today_id = today_task.id

        response = client.delete(
            "/schedule/subscription?remove_future_tasks=true",
            headers=auth_headers,
        )

        assert response.status_code == 200
        db.expire_all()
        assert db.query(DayTask).filter(DayTask.id == removable_id).count() == 0
        for kept_id in (protected_id, today_id):
            kept = db.query(DayTask).filter(DayTask.id == kept_id).one()
            assert kept.schedule_subscription_id is None
            assert kept.schedule_event_key is None

    def test_week_view_is_separate_and_filterable(self, client, db, user, auth_headers):
        from schedule_sync import sync_subscription

        monday = date.today() + timedelta(days=(7 - date.today().weekday()))
        subscription = _subscription(db, user)
        sync_subscription(
            db,
            subscription,
            ics_text=_ics(
                _event(monday, subject="Алгебра", location="Лекция / online"),
                _event(
                    monday + timedelta(days=1),
                    subject="Базы данных",
                    location="Лабораторная / 3а-512",
                ),
            ),
            now=datetime.combine(date.today(), time(12, 0)),
        )

        response = client.get(
            f"/schedule/week?week_start={monday.isoformat()}&lesson_type=lab",
            headers=auth_headers,
        )

        assert response.status_code == 200
        body = response.json()
        assert body["connected"] is True
        assert [event["subject"] for event in body["events"]] == ["Базы данных"]

    def test_week_view_without_a_subscription_is_empty(self, client, auth_headers):
        r = client.get("/schedule/week?week_start=2027-01-04", headers=auth_headers)
        assert (r.status_code, r.json()["connected"], r.json()["events"]) == (200, False, [])

    def test_week_view_rejects_an_unknown_lesson_type(self, client, auth_headers):
        r = client.get("/schedule/week?week_start=2027-01-04&lesson_type=exam", headers=auth_headers)
        assert (r.status_code, r.json()["detail"]) == (400, "Неизвестный тип занятия")

    def test_week_view_needs_a_week(self, client, auth_headers):
        assert client.get("/schedule/week", headers=auth_headers).status_code == 422


FEED_URL = "https://stud.l9labs.ru/bot/ics/test-token"


def _resolve_to(monkeypatch, *addresses: str) -> None:
    monkeypatch.setattr(
        "schedule_sync.socket.getaddrinfo",
        lambda *args, **kwargs: [(None, None, None, "", (address, 443)) for address in addresses],
    )


class TestFeedAddressGuard:
    @pytest.mark.parametrize(
        "addresses",
        [
            ("127.0.0.1",),
            ("10.0.0.5",),
            ("192.168.1.10",),
            ("169.254.169.254",),
            ("0.0.0.0",),
            ("224.0.0.1",),
            ("::1",),
            ("fd00::1",),
            ("8.8.8.8", "127.0.0.1"),
            (),
        ],
    )
    def test_feed_is_not_requested_from_a_non_public_address(self, monkeypatch, addresses):
        from schedule_sync import ScheduleSyncError, fetch_ics

        _resolve_to(monkeypatch, *addresses)
        monkeypatch.setattr(
            "schedule_sync.build_opener", lambda *handlers: pytest.fail("the feed was requested")
        )
        with pytest.raises(ScheduleSyncError):
            fetch_ics(FEED_URL)

    def test_unresolvable_host_is_a_sync_error(self, monkeypatch):
        from schedule_sync import ScheduleSyncError, fetch_ics

        def fail(*args, **kwargs):
            raise OSError("no such host")

        monkeypatch.setattr("schedule_sync.socket.getaddrinfo", fail)
        with pytest.raises(ScheduleSyncError):
            fetch_ics(FEED_URL)

    @staticmethod
    def _redirect(new_url: str):
        from schedule_sync import _SafeRedirectHandler

        return _SafeRedirectHandler().redirect_request(Request(FEED_URL), None, 302, "Found", {}, new_url)

    def test_redirect_to_a_foreign_host_is_rejected(self, monkeypatch):
        from schedule_sync import ScheduleSyncError

        _resolve_to(monkeypatch, "8.8.8.8")
        with pytest.raises(ScheduleSyncError):
            self._redirect("https://evil.example/ics")

    def test_redirect_to_an_allowed_host_with_a_private_address_is_rejected(self, monkeypatch):
        from schedule_sync import ScheduleSyncError

        _resolve_to(monkeypatch, "10.0.0.5")
        with pytest.raises(ScheduleSyncError):
            self._redirect("https://files.stud.l9labs.ru/ics")

    def test_redirect_inside_the_service_is_followed(self, monkeypatch):
        _resolve_to(monkeypatch, "8.8.8.8")
        request = self._redirect("https://files.stud.l9labs.ru/ics")
        assert request.full_url == "https://files.stud.l9labs.ru/ics"


class _FeedResponse:
    def __init__(self, payload: bytes, content_length: str | None = None):
        self.payload = payload
        self.headers = {} if content_length is None else {"Content-Length": content_length}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self, limit: int) -> bytes:
        return self.payload[:limit]


class TestFeedDownload:
    @pytest.fixture
    def serve(self, monkeypatch):
        import schedule_sync

        _resolve_to(monkeypatch, "8.8.8.8")

        def install(outcome):
            class Opener:
                def open(self, request, timeout):
                    if isinstance(outcome, Exception):
                        raise outcome
                    return outcome

            def build(*handlers):
                assert any(isinstance(item, schedule_sync._SafeRedirectHandler) for item in handlers)
                return Opener()

            monkeypatch.setattr(schedule_sync, "build_opener", build)

        return install

    def test_feed_is_decoded_without_the_bom(self, serve):
        from schedule_sync import fetch_ics

        serve(_FeedResponse("\ufeffРасписание".encode("utf-8"), "not-a-number"))
        assert fetch_ics(FEED_URL) == "Расписание"

    def test_size_limit_is_inclusive(self, serve):
        from schedule_sync import MAX_ICS_BYTES, fetch_ics

        serve(_FeedResponse(b"x" * MAX_ICS_BYTES, str(MAX_ICS_BYTES)))
        assert len(fetch_ics(FEED_URL)) == MAX_ICS_BYTES

    @pytest.mark.parametrize("declared", [True, False])
    def test_oversized_feed_is_rejected(self, serve, declared):
        from schedule_sync import MAX_ICS_BYTES, ScheduleSyncError, fetch_ics

        if declared:
            serve(_FeedResponse(b"", str(MAX_ICS_BYTES + 1)))
        else:
            serve(_FeedResponse(b"x" * (MAX_ICS_BYTES + 1)))
        with pytest.raises(ScheduleSyncError, match="больше 2 МБ"):
            fetch_ics(FEED_URL)

    @pytest.mark.parametrize(
        "outcome, message",
        [
            (_FeedResponse("Расписание".encode("cp1251")), "UTF-8"),
            (HTTPError(FEED_URL, 503, "Service Unavailable", {}, None), "HTTP 503"),
            (URLError("connection refused"), "Не удалось загрузить"),
            (TimeoutError(), "Не удалось загрузить"),
        ],
    )
    def test_download_problem_is_a_sync_error(self, serve, outcome, message):
        from schedule_sync import ScheduleSyncError, fetch_ics

        serve(outcome)
        with pytest.raises(ScheduleSyncError, match=message):
            fetch_ics(FEED_URL)


class TestSubscriptionEndpoints:
    @pytest.fixture
    def feed(self, monkeypatch):
        """Stands in for the remote service: answers with `text` or raises `error`."""

        class Feed:
            text = _ics(_event(date.today() + timedelta(days=8), subject="Базы данных (1)"))
            error: Exception | None = None

        state = Feed()
        state.requested = []

        def fetch(url: str) -> str:
            state.requested.append(url)
            if state.error is not None:
                raise state.error
            return state.text

        monkeypatch.setattr("schedule_sync.fetch_ics", fetch)
        return state

    @staticmethod
    def _save(client, headers, **body):
        return client.post("/schedule/subscription", headers=headers, json=body)

    def test_first_save_downloads_the_schedule(self, client, db, user, auth_headers, feed):
        from db import DayTask

        response = self._save(client, auth_headers, feed_url=FEED_URL, subgroup="1")

        assert response.status_code == 200
        assert response.json()["events"] == 1
        assert feed.requested == [FEED_URL]
        assert db.query(DayTask).filter(DayTask.user_id == user.id).count() == 1
        state = client.get("/schedule/subscription", headers=auth_headers).json()
        assert state["connected"] is True
        assert state["subgroup"] == "1"
        assert state["last_synced_at"] is not None
        assert "test-token" not in state["feed_url_masked"]

    def test_first_save_needs_a_link(self, client, auth_headers, feed):
        assert self._save(client, auth_headers, subgroup="all").status_code == 400
        assert feed.requested == []

    def test_changing_the_subgroup_applies_an_unchanged_feed_again(
        self, client, db, user, auth_headers, feed
    ):
        from db import DayTask

        assert self._save(client, auth_headers, feed_url=FEED_URL, subgroup="1").status_code == 200
        response = self._save(client, auth_headers, subgroup="2")

        assert response.status_code == 200
        assert response.json()["unchanged"] is False
        assert feed.requested == [FEED_URL, FEED_URL]
        assert db.query(DayTask).filter(DayTask.user_id == user.id).count() == 0

    def test_new_link_replaces_the_old_one(self, client, db, user, auth_headers, feed):
        from db import ScheduleSubscription

        subscription_id = _subscription(db, user).id
        new_url = "https://stud.l9labs.ru/bot/ics/another-token"
        assert self._save(client, auth_headers, feed_url=new_url, subgroup="all").status_code == 200

        db.expire_all()
        row = db.query(ScheduleSubscription).filter(ScheduleSubscription.user_id == user.id).one()
        assert (row.id, row.feed_url) == (subscription_id, new_url)
        assert feed.requested == [new_url]

    def test_sync_now_reports_an_unchanged_feed(self, client, db, user, auth_headers, feed):
        _subscription(db, user)
        first = client.post("/schedule/sync", headers=auth_headers)
        second = client.post("/schedule/sync", headers=auth_headers)
        assert (first.status_code, first.json()["unchanged"]) == (200, False)
        assert (second.status_code, second.json()["unchanged"]) == (200, True)

    def test_sync_now_uses_only_the_callers_subscription(
        self, client, db, other_user, auth_headers, feed
    ):
        _subscription(db, other_user)
        assert client.post("/schedule/sync", headers=auth_headers).status_code == 404
        assert feed.requested == []

    @pytest.mark.parametrize("path", ["/schedule/subscription", "/schedule/sync"])
    def test_failed_download_is_reported_and_stored(self, client, db, user, auth_headers, feed, path):
        from schedule_sync import ScheduleSyncError

        subscription = _subscription(db, user)
        feed.error = ScheduleSyncError("Сервис расписания вернул ошибку HTTP 503")
        body = {"subgroup": "all"} if path.endswith("subscription") else None

        response = client.post(path, headers=auth_headers, json=body)

        assert response.status_code == 400
        assert response.json()["detail"] == "Сервис расписания вернул ошибку HTTP 503"
        db.refresh(subscription)
        assert subscription.last_error == "Сервис расписания вернул ошибку HTTP 503"
        assert subscription.last_synced_at is None


class TestScheduleWorker:
    @pytest.mark.parametrize(
        "error, stored",
        [("download", "Сервис недоступен"), ("crash", "Внутренняя ошибка синхронизации")],
    )
    def test_one_broken_feed_does_not_stop_the_others(
        self, monkeypatch, _txn, db, user, other_user, developer, error, stored
    ):
        import schedule_worker
        from schedule_sync import ScheduleSyncError

        broken = _subscription(db, user)
        broken.feed_url = "https://stud.l9labs.ru/bot/ics/broken"
        good = _subscription(db, other_user)
        good.feed_url = "https://stud.l9labs.ru/bot/ics/good"
        good.last_attempt_at = datetime(2026, 9, 1, 7, 59)
        slot = datetime(2026, 9, 1, 8)
        attempted = _subscription(db, developer)
        attempted.feed_url = "https://stud.l9labs.ru/bot/ics/attempted"
        attempted.last_attempt_at = slot
        db.commit()
        requested = []

        def fetch(url: str) -> str:
            requested.append(url.rsplit("/", 1)[-1])
            if url.endswith("broken"):
                raise ScheduleSyncError(stored) if error == "download" else RuntimeError("boom")
            return _ics(_event(date.today() + timedelta(days=8)))

        monkeypatch.setattr("schedule_sync.fetch_ics", fetch)
        # The worker opens its own sessions; keep them inside the rolled back transaction.
        monkeypatch.setattr(
            schedule_worker,
            "SessionLocal",
            lambda: Session(bind=_txn, join_transaction_mode="create_savepoint"),
        )

        schedule_worker._sync_all(slot)

        db.expire_all()
        assert sorted(requested) == ["broken", "good"]
        assert broken.last_error == stored
        assert broken.last_synced_at is None
        assert good.last_error is None
        assert good.last_synced_at is not None
        assert attempted.last_attempt_at == slot
