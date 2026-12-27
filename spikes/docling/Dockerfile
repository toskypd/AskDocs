# Spike 3: Docling 2 on CPU in Docker.
FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
ENV UV_SYSTEM_PYTHON=1 UV_NO_CACHE=1
RUN uv pip install --index-url https://download.pytorch.org/whl/cpu torch torchvision \
 && uv pip install "docling[rapidocr]==2.159.2"
RUN docling-tools models download layout tableformer rapidocr
# No network at parse time: every model is baked into the image.
ENV HF_HUB_OFFLINE=1
WORKDIR /spike
COPY parse.py .
ENTRYPOINT ["python", "parse.py"]
