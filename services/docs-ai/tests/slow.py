"""Stand-in parse targets for watchdog tests."""

import os
import time


def target(path: str, filename: str) -> dict:
    if "slow" in filename:
        time.sleep(60)
    if "crash" in filename:
        os._exit(1)
    return {"pageCount": 0, "blocks": [{"type": "paragraph", "text": filename, "page": None}]}
