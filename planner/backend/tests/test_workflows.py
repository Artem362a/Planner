"""Deploy holds the production secrets, so what may start it is pinned here."""
from __future__ import annotations

from pathlib import Path

import pytest
import yaml

WORKFLOWS = Path(__file__).resolve().parents[3] / ".github" / "workflows"


def _load(name: str) -> dict:
    return yaml.safe_load((WORKFLOWS / name).read_text(encoding="utf-8"))


@pytest.mark.parametrize("job", ["deploy-backend", "deploy-frontend"])
def test_deploy_runs_only_after_a_push_to_main_of_this_repository(job):
    # `branches: [main]` compares only the branch name, and a fork's pull
    # request can come from a branch named main as well.
    condition = " ".join(_load("deploy.yml")["jobs"][job]["if"].split())
    assert sorted(condition.split(" && ")) == [
        "github.event.workflow_run.conclusion == 'success'",
        "github.event.workflow_run.event == 'push'",
        "github.event.workflow_run.head_branch == 'main'",
        "github.event.workflow_run.head_repository.full_name == github.repository",
    ]


@pytest.mark.parametrize("name", ["ci.yml", "deploy.yml"])
def test_workflow_token_is_read_only(name):
    workflow = _load(name)
    assert workflow["permissions"] == {"contents": "read"}
    assert not any("permissions" in job for job in workflow["jobs"].values())
