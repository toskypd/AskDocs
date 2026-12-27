"""HTTP layer: token, error format, parse and rerank endpoints."""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from docs_ai.app import create_app
from docs_ai.config import Settings

TOKEN = "t" * 32


@pytest.fixture(scope="module")
def client():
    app = create_app(
        Settings(token=TOKEN, parse_target="tests.slow:target", warm_on_start=False, parse_timeout_seconds=2)
    )
    with TestClient(app) as c:
        deadline = time.time() + 120
        while time.time() < deadline and c.get("/health").status_code != 200:
            time.sleep(0.5)
        yield c


def auth(token: str = TOKEN) -> dict[str, str]:
    return {"x-internal-token": token}


def test_health_reports_ready(client):
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["checks"] == {"parser": True, "reranker": True}


@pytest.mark.parametrize("path", ["/parse", "/rerank"])
def test_token_required(client, path):
    assert client.post(path, headers=auth("wrong" * 8)).status_code == 401
    assert client.post(path).json()["error"]["code"] == "UNAUTHENTICATED"


def test_parse_returns_blocks(client):
    res = client.post("/parse", headers=auth(), files={"file": ("a.txt", b"hello", "text/plain")})
    assert res.status_code == 200
    assert res.json()["blocks"][0]["text"] == "a.txt"


def test_parse_timeout_is_a_temporary_error(client):
    res = client.post("/parse", headers=auth(), files={"file": ("slow.pdf", b"%PDF", "application/pdf")})
    assert res.status_code == 504
    assert res.json()["error"]["code"] == "PARSE_TIMEOUT"


def test_parse_never_uses_the_upload_name_as_a_path(client):
    res = client.post("/parse", headers=auth(), files={"file": ("../../etc/passwd.txt", b"x", "text/plain")})
    assert res.status_code == 200
    assert res.json()["blocks"][0]["text"] == "passwd.txt"


def test_rerank_scores_40_passages_in_order(client):
    passages = ["Refunds on the Pro plan are available within 30 days."] + [
        f"Unrelated filler text {i}." for i in range(39)
    ]
    started = time.perf_counter()
    res = client.post(
        "/rerank", headers=auth(), json={"query": "How do Pro plan refunds work?", "passages": passages}
    )
    elapsed = time.perf_counter() - started
    assert res.status_code == 200
    scores = res.json()["scores"]
    assert len(scores) == 40
    assert max(range(40), key=lambda i: scores[i]) == 0
    assert elapsed < 2.0


def test_rerank_rejects_unlisted_models(client):
    res = client.post(
        "/rerank",
        headers=auth(),
        json={"query": "q", "passages": ["p"], "model": "jinaai/jina-reranker-v2-base-multilingual"},
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "MODEL_NOT_ALLOWED"


def test_rerank_limits_passage_count(client):
    res = client.post("/rerank", headers=auth(), json={"query": "q", "passages": ["p"] * 65})
    assert res.status_code == 422
