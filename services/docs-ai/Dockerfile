# docs-ai: document parsing and reranking. Internal service; never expose it publicly.
FROM python:3.13-slim AS base
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    # Fonts matter: PDFs often use standard fonts without embedding them. Without system fonts the
    # page image the layout model sees has no text, and borderless tables are missed.
    fonts-liberation fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 app
ENV UV_NO_CACHE=1 UV_PROJECT_ENVIRONMENT=/opt/venv PATH="/opt/venv/bin:$PATH" \
    HF_HOME=/opt/models/hf DOCLING_ARTIFACTS_PATH=/opt/models/docling PYTHONUNBUFFERED=1
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev
# Bake every model into the image so parsing never needs the network.
RUN docling-tools models download -o /opt/models/docling layout tableformer rapidocr \
 && python -c "from fastembed.rerank.cross_encoder import TextCrossEncoder; TextCrossEncoder('Xenova/ms-marco-MiniLM-L-6-v2', cache_dir='/opt/models/fastembed')" \
 && chown -R app:app /opt/models
ENV HF_HUB_OFFLINE=1 FASTEMBED_CACHE_PATH=/opt/models/fastembed
COPY docs_ai ./docs_ai
USER app
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --start-period=120s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health').status==200 else 1)"
CMD ["python", "-m", "docs_ai.app"]
