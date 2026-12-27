"""FastAPI app: POST /parse, POST /rerank, GET /health.

Internal only: every route except /health needs the token.
"""

from __future__ import annotations

import asyncio
import hmac
import logging
import os
import tempfile
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Header, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import rerank
from .config import ALLOWED_RERANK_MODELS, Settings, load_settings
from .errors import ParseError
from .worker import ParseWorker

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO").upper(), format="%(asctime)s %(levelname)s %(name)s %(message)s"
)
log = logging.getLogger("docs_ai")


class RerankRequest(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    passages: list[str] = Field(max_length=64)
    model: str | None = None


def error(code: str, message: str, status: int) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    worker = ParseWorker(settings.parse_target, settings.parse_timeout_seconds, warm=settings.warm_on_start)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        worker.start()
        # Load the default reranker in the background; /health reports ready once it is in memory.
        threading.Thread(target=rerank.load, args=(settings.rerank_model,), daemon=True).start()
        yield
        worker.stop()

    app = FastAPI(title="docs-ai", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.worker = worker

    async def require_token(x_internal_token: str = Header(default="")) -> None:
        if not hmac.compare_digest(x_internal_token.encode(), settings.token.encode()):
            raise _Unauthorized()

    @app.exception_handler(_Unauthorized)
    async def _unauthorized(_req: Request, _exc: _Unauthorized) -> JSONResponse:
        return error("UNAUTHENTICATED", "Missing or wrong internal token.", 401)

    @app.exception_handler(ParseError)
    async def _parse_error(_req: Request, exc: ParseError) -> JSONResponse:
        return error(exc.code, exc.message, exc.status)

    @app.get("/health")
    async def health() -> JSONResponse:
        checks = {"parser": worker.ready, "reranker": rerank.is_loaded(settings.rerank_model)}
        return JSONResponse(
            {"ok": all(checks.values()), "checks": checks}, status_code=200 if all(checks.values()) else 503
        )

    @app.post("/parse", dependencies=[Depends(require_token)])
    async def parse(file: UploadFile) -> JSONResponse:
        filename = Path(file.filename or "upload").name
        with tempfile.TemporaryDirectory(prefix="docs-ai-") as tmp:
            # Never use the uploaded name as a path: only its extension is kept.
            path = os.path.join(tmp, "input" + Path(filename).suffix.lower())
            size = 0
            with open(path, "wb") as out:
                while chunk := await file.read(1024 * 1024):
                    size += len(chunk)
                    if size > settings.max_upload_bytes:
                        return error("FILE_TOO_LARGE", "The file is larger than the size limit.", 413)
                    out.write(chunk)
            result = await run_in_threadpool(worker.parse, path, filename)
        return JSONResponse(result)

    @app.post("/rerank", dependencies=[Depends(require_token)])
    async def do_rerank(body: RerankRequest) -> JSONResponse:
        model = body.model or settings.rerank_model
        if model not in ALLOWED_RERANK_MODELS:
            return error("MODEL_NOT_ALLOWED", "This rerank model is not allowed.", 400)
        scores = await asyncio.to_thread(rerank.score, model, body.query, body.passages)
        return JSONResponse({"scores": scores, "model": model})

    return app


class _Unauthorized(Exception):
    pass


def main() -> None:
    import uvicorn

    # Binds all interfaces inside its container; docker-compose never publishes it beyond localhost.
    host = os.environ.get("HOST", "0.0.0.0")  # noqa: S104
    uvicorn.run(create_app(), host=host, port=int(os.environ.get("PORT", "8000")))  # noqa: S104


if __name__ == "__main__":
    main()
