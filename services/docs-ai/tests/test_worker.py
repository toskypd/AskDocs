"""The watchdog kills a stuck or crashed parse and keeps serving."""

from __future__ import annotations

import pytest

from docs_ai.errors import ParseError
from docs_ai.worker import ParseWorker


@pytest.fixture
def worker():
    w = ParseWorker("tests.slow:target", timeout_seconds=1.5, warm=False)
    w.start()
    yield w
    w.stop()


def test_normal_parse(worker):
    assert worker.parse("/dev/null", "fine.txt")["blocks"][0]["text"] == "fine.txt"


def test_timeout_kills_and_restarts(worker):
    with pytest.raises(ParseError) as err:
        worker.parse("/dev/null", "slow.pdf")
    assert err.value.code == "PARSE_TIMEOUT"
    assert err.value.status == 504
    assert worker.restarts == 1
    assert worker.parse("/dev/null", "after.txt")["blocks"][0]["text"] == "after.txt"


def test_crash_restarts(worker):
    with pytest.raises(ParseError) as err:
        worker.parse("/dev/null", "crash.pdf")
    assert err.value.code == "PARSER_CRASHED"
    assert err.value.status == 503
    assert worker.parse("/dev/null", "again.txt")["blocks"][0]["text"] == "again.txt"


def test_crash_during_startup_is_detected_and_restarted():
    w = ParseWorker("tests.crash_on_start:target", timeout_seconds=1.5, warm=True, startup_seconds=30)
    w.start()
    try:
        with pytest.raises(ParseError) as err:
            w.parse("/dev/null", "any.txt")
        assert err.value.code == "PARSER_CRASHED"
        assert w.restarts == 1
    finally:
        w.stop()
