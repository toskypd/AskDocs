"""Settings from environment variables. The service refuses to start without its internal token."""

import os
from dataclasses import dataclass, field

DEFAULT_RERANK_MODEL = "Xenova/ms-marco-MiniLM-L-6-v2"
# Only these may be loaded, so a request can never make the service download an arbitrary model.
# Both are Apache-2.0. Do not add jinaai/jina-reranker-v2-base-multilingual (non-commercial licence).
ALLOWED_RERANK_MODELS = frozenset({DEFAULT_RERANK_MODEL, "BAAI/bge-reranker-v2-m3-int8"})


@dataclass(frozen=True)
class Settings:
    token: str
    rerank_model: str = DEFAULT_RERANK_MODEL
    parse_timeout_seconds: float = 300.0
    max_upload_bytes: int = 52_428_800
    max_rerank_passages: int = 64
    artifacts_path: str | None = None
    parse_target: str = "docs_ai.parsing:parse_file"
    warm_on_start: bool = True
    extra: dict[str, str] = field(default_factory=dict)


def load_settings(env: dict[str, str] | None = None) -> Settings:
    env = dict(os.environ if env is None else env)
    token = env.get("DOCS_AI_TOKEN", "").strip()
    if len(token) < 16:
        raise SystemExit("DOCS_AI_TOKEN is required and must be at least 16 characters.")
    model = env.get("RERANK_MODEL", "").strip() or DEFAULT_RERANK_MODEL
    if model not in ALLOWED_RERANK_MODELS:
        raise SystemExit(f"RERANK_MODEL must be one of: {', '.join(sorted(ALLOWED_RERANK_MODELS))}")
    return Settings(
        token=token,
        rerank_model=model,
        parse_timeout_seconds=float(env.get("PARSE_TIMEOUT_SECONDS", "300")),
        max_upload_bytes=int(env.get("MAX_UPLOAD_BYTES", "52428800")),
        artifacts_path=env.get("DOCLING_ARTIFACTS_PATH") or None,
        parse_target=env.get("PARSE_TARGET", "docs_ai.parsing:parse_file"),
        warm_on_start=env.get("WARM_ON_START", "true").lower() != "false",
    )
