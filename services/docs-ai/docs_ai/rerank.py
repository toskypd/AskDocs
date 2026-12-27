"""Cross-encoder reranking with FastEmbed. Models load once and stay in memory."""

from __future__ import annotations

import threading
from typing import Any

from .config import ALLOWED_RERANK_MODELS

_models: dict[str, Any] = {}
_lock = threading.Lock()


def load(model: str) -> Any:
    if model not in ALLOWED_RERANK_MODELS:
        raise ValueError(f"model not allowed: {model}")
    with _lock:
        if model not in _models:
            from fastembed.rerank.cross_encoder import TextCrossEncoder

            _models[model] = TextCrossEncoder(model_name=model)
        return _models[model]


def is_loaded(model: str) -> bool:
    return model in _models


def score(model: str, query: str, passages: list[str]) -> list[float]:
    if not passages:
        return []
    return [float(s) for s in load(model).rerank(query, passages, batch_size=64)]
