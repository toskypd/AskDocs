"""A long-lived parse process with a watchdog.

Docling takes about 15 seconds to load its models, so one warm process serves every request.
If a file takes longer than the time limit, or the process dies, it is killed and replaced, and
the request fails with a temporary error so the queue retries it.
"""

from __future__ import annotations

import importlib
import logging
import multiprocessing as mp
import threading
import time
from multiprocessing.connection import Connection
from typing import Any

from .errors import ParseError, crashed, timeout

log = logging.getLogger("docs_ai.worker")


def _resolve(target: str) -> Any:
    module, name = target.split(":")
    return getattr(importlib.import_module(module), name)


def _serve(conn: Connection, target: str, warm: bool) -> None:
    fn = _resolve(target)
    if warm:
        warm_fn = getattr(importlib.import_module(target.split(":")[0]), "warm", None)
        if warm_fn:
            warm_fn()
    conn.send(("ready",))
    while True:
        try:
            job = conn.recv()
        except EOFError:
            return
        path, filename = job
        try:
            conn.send(("ok", fn(path, filename)))
        except ParseError as exc:
            conn.send(("error", exc.code, exc.message, exc.status))
        except Exception as exc:
            log.exception("parse failed")
            conn.send(
                ("error", "UNREADABLE_FILE", f"This file could not be read ({type(exc).__name__}).", 422)
            )


class ParseWorker:
    def __init__(self, target: str, timeout_seconds: float, warm: bool = True, startup_seconds: float = 600):
        self._target = target
        self._timeout = timeout_seconds
        self._startup = startup_seconds
        self._warm = warm
        self._lock = threading.Lock()
        self._ctx = mp.get_context("spawn")
        self._proc: Any = None
        self._conn: Connection | None = None
        self._ready = threading.Event()
        self.restarts = 0

    @property
    def ready(self) -> bool:
        return self._ready.is_set()

    def start(self) -> None:
        parent, child = self._ctx.Pipe()
        self._proc = self._ctx.Process(target=_serve, args=(child, self._target, self._warm), daemon=True)
        self._proc.start()
        child.close()
        self._conn = parent
        threading.Thread(target=self._await_ready, args=(parent,), daemon=True).start()

    def _await_ready(self, conn: Connection) -> None:
        # Model loading can take a while; readiness is reported through /health meanwhile.
        try:
            if conn.poll(self._startup) and conn.recv() == ("ready",):
                self._ready.set()
                log.info("parse worker ready")
        except (EOFError, OSError):
            log.error("parse worker died while starting")

    def _restart(self) -> None:
        self._ready.clear()
        if self._proc is not None and self._proc.is_alive():
            self._proc.kill()
        if self._proc is not None:
            self._proc.join(5)
        if self._conn is not None:
            self._conn.close()
        self.restarts += 1
        self.start()

    def _wait_ready(self) -> bool:
        """Waits for start-up, but gives up at once if the process died (for example loading models)."""
        deadline = time.monotonic() + self._startup
        while not self._ready.wait(0.5):
            if self._proc is None or not self._proc.is_alive() or time.monotonic() > deadline:
                return False
        return True

    def stop(self) -> None:
        if self._proc is not None and self._proc.is_alive():
            self._proc.kill()
            self._proc.join(5)

    def parse(self, path: str, filename: str) -> dict[str, Any]:
        with self._lock:
            # Wait for start-up (or a restart) without counting it against this file's time limit.
            if not self._wait_ready():
                # Died or hung while starting: replace it, so the queue's retry gets a fresh process.
                log.error("parse worker did not start; restarting")
                self._restart()
                raise crashed()
            assert self._conn is not None
            started = time.monotonic()
            try:
                self._conn.send((path, filename))
                if not self._conn.poll(self._timeout):
                    log.warning("parse timed out; restarting worker", extra={"seconds": self._timeout})
                    self._restart()
                    raise timeout(self._timeout)
                reply = self._conn.recv()
            except (EOFError, OSError, BrokenPipeError) as exc:
                log.error("parse worker crashed; restarting")
                self._restart()
                raise crashed() from exc
            log.info("parsed file", extra={"seconds": round(time.monotonic() - started, 2)})
            if reply[0] == "ok":
                return reply[1]
            _, code, message, status = reply
            raise ParseError(code, message, status)
