"""End-to-end smoke test for every MCP tool.

Each tool is called through a real in-memory MCP client session, so argument
parsing, the tool body, result conversion and output-schema validation all run
exactly as for Claude/ChatGPT. Failures are collected and reported together.
"""
from __future__ import annotations

import json
from datetime import date, timedelta

import anyio
import pytest
from mcp.server.auth.provider import AccessToken
from mcp.shared.memory import create_connected_server_and_client_session
from sqlalchemy.orm import Session

import mcp_server
from db import DayTemplate, McpAllowlistEntry
from mcp_auth import MCP_RESOURCE_URL

ALL_SCOPES = [
    "planner:read", "tasks:create", "tasks:edit", "tasks:delete",
    "goals:create", "goals:edit", "goals:delete",
    "organizer:edit", "organizer:delete", "schedule:read", "feedback:read_all",
]


@pytest.fixture
def mcp_access(monkeypatch, _txn, db, developer):
    db.add(McpAllowlistEntry(user_id=developer.id, enabled=True))
    developer.daily_successes_enabled = True
    db.commit()
    access = AccessToken(
        token="smoke", client_id="smoke-client", scopes=ALL_SCOPES,
        subject=str(developer.id), resource=MCP_RESOURCE_URL, claims={"grant_id": 0},
    )
    monkeypatch.setattr(mcp_server, "get_access_token", lambda: access)
    monkeypatch.setattr(
        mcp_server, "SessionLocal",
        lambda: Session(bind=_txn, autoflush=False, join_transaction_mode="create_savepoint"),
    )
    return developer


def test_every_mcp_tool_succeeds_over_the_protocol(mcp_access, db):
    user = mcp_access
    day = date.today() + timedelta(days=3)
    week_start = day - timedelta(days=day.weekday())
    template = DayTemplate(
        user_id=user.id, name="Smoke", color="#f0e7ff",
        tasks_json=[{"title": "Template task", "duration_min": 20, "priority": "medium", "subtasks": []}],
    )
    db.add(template)
    db.commit()

    failures: list[str] = []
    called: set[str] = set()

    async def scenario():
        async with create_connected_server_and_client_session(mcp_server.mcp) as session:
            tools = {tool.name for tool in (await session.list_tools()).tools}

            async def call(tool, /, **arguments):
                called.add(tool)
                result = await session.call_tool(tool, arguments)
                if result.isError:
                    text = " ".join(getattr(c, "text", "") for c in result.content)
                    failures.append(f"{tool}({json.dumps(arguments, default=str)}): {text}")
                    return None
                if result.structuredContent is not None:
                    data = result.structuredContent
                    return data.get("result", data) if set(data) == {"result"} else data
                return json.loads(result.content[0].text) if result.content else None

            d, d2 = day.isoformat(), (day + timedelta(days=1)).isoformat()

            categories = await call("list_categories") or []
            category = await call("create_category", title="Смоук", color="#7ecf8a", icon="tag")
            if category:
                await call("edit_category", category_id=category["id"], title="Смоук 2", color="#7ecf8a", icon="tag")
            category_key = category["key"] if category else (categories[0]["key"] if categories else None)

            task = await call("create_day_task", day=d, title="Задача", start_time="09:00",
                              duration_min=30, category=category_key, subtasks=[{"title": "шаг"}],
                              remind_lead_min=10)
            await call("get_day_plan", day=d)
            if task:
                await call("edit_day_task", day=d, task_id=task["id"], title="Задача 2", clear_start_time=True)
                await call("edit_day_task", day=d, task_id=task["id"], remind_lead_min=-1)
                await call("complete_day_task", day=d, task_id=task["id"])
                await call("complete_day_task", day=d, task_id=task["id"], completed=False)
                await call("reschedule_day_task", task_id=task["id"], new_date=d2)
                plan = await call("get_day_plan", day=d2) or []
                moved = next((t for t in plan if t.get("title") == "Задача 2"), None)
                if moved:
                    await call("delete_day_task", day=d2, task_id=moved["id"])

            await call("set_day_start", day=d, start_time="07:30")
            await call("save_day_note", day=d, text="Заметка")
            await call("get_day_note", day=d)
            await call("get_day_note", day=d2)

            week = await call("create_week_task", name="Неделя", start_date=week_start.isoformat(),
                              end_date=(week_start + timedelta(days=6)).isoformat(),
                              category=category_key, subtasks=[{"title": "под"}])
            await call("create_week_task", name="Повтор", start_date=week_start.isoformat(),
                       end_date=(week_start + timedelta(days=6)).isoformat(),
                       task_type="recurring", repeat_days=[0, 2, 4])
            volume = await call("create_week_task", name="Объём", start_date=week_start.isoformat(),
                                end_date=(week_start + timedelta(days=6)).isoformat(),
                                task_type="volume", volume_value=100, volume_unit="стр.")
            await call("get_week_plan", week_start=week_start.isoformat())
            if volume:
                volume_day = (await call("get_day_plan", day=week_start.isoformat())) or []
                instance = next((t for t in volume_day if t.get("source_week_task_id") == volume["id"]), None)
                if instance is None:
                    failures.append("volume week task created no day instance")
                else:
                    logged = await call("log_day_task_volume", day=week_start.isoformat(),
                                        task_id=instance["id"], done=40)
                    if logged and (logged.get("volume") or {}).get("done_total") != 40:
                        failures.append(f"log_day_task_volume returned {logged.get('volume')}")
            if week:
                await call("edit_week_task", task_id=week["id"], name="Неделя 2", important=True)
                await call("edit_week_task", task_id=week["id"], status=1)
                await call("delete_week_task", task_id=week["id"])

            inbox = await call("create_inbox_item", title="Входящее", description="опис",
                               category=category_key, subtasks=[{"title": "x"}])
            await call("list_inbox")
            if inbox:
                await call("edit_inbox_item", task_id=inbox["id"], title="Входящее 2")
                await call("schedule_inbox_item_for_day", task_id=inbox["id"], day=d)
            inbox2 = await call("create_inbox_item", title="На неделю")
            if inbox2:
                await call("schedule_inbox_item_for_week", task_id=inbox2["id"], week_start=week_start.isoformat())
            inbox3 = await call("create_inbox_item", title="Удалить")
            if inbox3:
                await call("delete_inbox_item", task_id=inbox3["id"])

            goal = await call("create_goal", title="Цель", target_date=(day + timedelta(days=30)).isoformat(),
                              has_stages=True, category_key=category_key)
            await call("create_goal", title="Регулярная", target_date=(day + timedelta(days=30)).isoformat(),
                       goal_type="recurring", repeat_unit="week")
            await call("list_goals")
            if goal:
                await call("edit_goal", goal_id=goal["id"], title="Цель 2", description="d")
                # create_goal_stage возвращает цель целиком — этап ищем в её stages.
                with_stage = await call("create_goal_stage", goal_id=goal["id"], title="Этап", planned_date=d)
                stage = next((st for st in (with_stage or {}).get("stages", []) if st.get("title") == "Этап"), None)
                if with_stage and stage is None:
                    failures.append("create_goal_stage: created stage not found in the returned goal")
                if stage:
                    await call("edit_goal_stage", goal_id=goal["id"], stage_id=stage["id"], done=True)
                    await call("delete_goal_stage", goal_id=goal["id"], stage_id=stage["id"])
                await call("edit_goal", goal_id=goal["id"], status="completed")
                await call("delete_goal", goal_id=goal["id"])

            remind_at = (day + timedelta(days=1)).isoformat() + "T10:00"
            reminder = await call("create_reminder", text="Напомни", remind_at=remind_at,
                                  recur_every=1, recur_unit="week")
            await call("list_reminders")
            if reminder:
                await call("snooze_reminder", reminder_id=reminder["id"], minutes=15)
                await call("delete_reminder", reminder_id=reminder["id"])

            await call("get_statistics", period_days=30)
            await call("get_statistics", period_days=365)
            await call("get_university_schedule", week_start=week_start.isoformat())
            await call("list_user_feedback", limit=10)
            await call("list_templates")
            await call("apply_day_template", template_id=template.id, day=d2)

            success = await call("create_daily_success", day=d, text="Получилось",
                                 category_id=category["id"] if category else None)
            await call("list_daily_successes", start_date=d, end_date=d2)
            await call("get_daily_successes_summary", start_date=d, end_date=d2)
            if success:
                await call("edit_daily_success", success_id=success["id"], text="Ещё лучше", clear_category=True)
                await call("delete_daily_success", success_id=success["id"])

            if category:
                await call("delete_category", category_id=category["id"])

            return tools

    tools = anyio.run(scenario)
    assert not failures, "MCP tools failed:\n" + "\n".join(failures)
    assert tools - called == set(), f"tools not covered by the smoke test: {sorted(tools - called)}"
