"""A parse target whose start-up (model loading) crashes, for the watchdog test."""

import os


def warm() -> None:
    os._exit(1)


def target(path: str, filename: str) -> dict:
    return {"pageCount": 0, "blocks": []}
