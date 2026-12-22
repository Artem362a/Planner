"""Tests for /legal/* endpoints.

The legal docs live in backend/docs/, which is deployed separately and may not
be present in a checkout, so the tests bring their own directory.
"""
from __future__ import annotations

import pytest

LEGAL_DOCS = {
    "/legal/user-agreement": "user_agree.txt",
    "/legal/personal-data-policy": "personal_data_policy.txt",
    "/legal/feedback-consent": "rev_connect_form.txt",
}


@pytest.fixture
def docs_dir(monkeypatch, tmp_path):
    monkeypatch.setattr("routers.legal.DOCS_DIR", tmp_path)
    return tmp_path


@pytest.mark.parametrize("path", LEGAL_DOCS)
def test_legal_document_is_public_plain_text(client, docs_dir, path):
    for name in LEGAL_DOCS.values():
        (docs_dir / name).write_text(f"Текст документа {name}", encoding="utf-8")

    r = client.get(path)

    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/plain")
    assert r.text == f"Текст документа {LEGAL_DOCS[path]}"


@pytest.mark.parametrize("path", LEGAL_DOCS)
def test_missing_legal_document_is_404(client, docs_dir, path):
    assert client.get(path).status_code == 404
