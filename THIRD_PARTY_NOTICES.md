# Third-party notices

This project is MIT licensed (see [LICENSE](LICENSE)). It depends on the software and models below, each under its own licence. `pnpm licenses:check` lists every installed JavaScript package and fails on any licence outside MIT, Apache-2.0, BSD, ISC and similar permissive licences, except the documented exceptions at the end.

## Main JavaScript dependencies

| Package | Licence | Used for |
| --- | --- | --- |
| express | MIT | HTTP API |
| zod | MIT | input and config validation |
| ai, @ai-sdk/openai, @ai-sdk/provider | Apache-2.0 | LLM calls, embeddings, streaming |
| @openrouter/ai-sdk-provider | Apache-2.0 | chat models through OpenRouter |
| @qdrant/js-client-rest | Apache-2.0 | vector search client |
| prisma, @prisma/client, @prisma/adapter-pg | Apache-2.0 | database access and migrations |
| pg | MIT | PostgreSQL driver |
| better-auth | MIT | sign-in and sessions |
| bullmq | MIT | background jobs |
| ioredis | MIT | queue connection |
| busboy | MIT | streaming file uploads |
| gpt-tokenizer | MIT | token counting |
| pino | MIT | logs |
| next, react, react-dom | MIT | admin panel |
| tailwindcss | MIT | admin panel styles |
| vite | MIT | widget build |
| @biomejs/biome | MIT OR Apache-2.0 | lint and format |
| vitest | MIT | tests |
| testcontainers | MIT | integration tests |
| @playwright/test | Apache-2.0 | end-to-end tests |

## Python service

| Package | Licence | Used for |
| --- | --- | --- |
| fastapi | MIT | HTTP service |
| uvicorn | BSD-3-Clause | ASGI server |
| python-multipart | Apache-2.0 | file uploads |
| pydantic | MIT | validation |
| docling | MIT | document parsing |
| rapidocr, onnxruntime | Apache-2.0, MIT | OCR |
| torch (CPU build) | BSD-3-Clause | Docling layout and table models |
| fastembed | Apache-2.0 | reranking |

Some Python wheels bundle native libraries under other licences. They are shared libraries loaded at run time, used unmodified, and they are not part of this repository's source; they only end up in the `docs-ai` Docker image you build:

| Library | Licence | Bundled by |
| --- | --- | --- |
| GEOS | LGPL-2.1 | shapely (Docling layout) |
| FFmpeg (libavcodec, libavformat, libavutil) | LGPL-2.1+ | opencv-python-headless (RapidOCR) |
| libgfortran, libquadmath | GPL-3.0 with GCC Runtime Library Exception | numpy, scipy, opencv-python-headless |

If you redistribute a built image, keep the licence files that ship with each package (`*.dist-info/licenses/` inside the image) and say where the library sources can be found (each licence file names it).

## AI models

| Model | Licence | Used for |
| --- | --- | --- |
| Xenova/ms-marco-MiniLM-L-6-v2 | Apache-2.0 | default reranker (English) |
| BAAI/bge-reranker-v2-m3 (int8 build) | Apache-2.0 | optional multilingual reranker |
| docling-project/docling-layout-heron | Apache-2.0 | page layout detection |
| docling-project/docling-models (TableFormer) | Apache-2.0 | table structure |
| RapidOCR PP-OCR models | Apache-2.0 | OCR |
| Qdrant BM25 (`qdrant/bm25`) | Apache-2.0 | keyword vectors, built into Qdrant |

Hosted models (OpenAI embeddings, chat models through OpenRouter) are used through their APIs under each provider's terms. None are bundled.

## Fonts in the docs-ai image

Installed from Debian packages so PDFs that use standard fonts without embedding them render correctly for layout analysis.

| Package | Licence |
| --- | --- |
| fonts-liberation | SIL Open Font License 1.1 |
| fonts-dejavu-core | Bitstream Vera Fonts licence (permissive) |

## Services run by docker-compose (not bundled)

| Service | Licence |
| --- | --- |
| PostgreSQL | PostgreSQL Licence |
| Valkey | BSD-3-Clause |
| Qdrant | Apache-2.0 |

## Documented exceptions

These packages are installed but never shipped or loaded by the running app:

| Package | Licence | Why it is present |
| --- | --- | --- |
| elkjs | EPL-2.0 | Graph layout inside Prisma Studio, part of the `prisma` CLI |
| lightningcss | MPL-2.0 | CSS build tool bundled with Vite and Tailwind CSS, used only at build time |
| caniuse-lite | CC-BY-4.0 | Browser support data from the Can I Use project (caniuse.com, by Alexis Deveria), used by Next.js at build time |

Removed on purpose: `sharp` (its libvips binary is LGPL-3.0). It is Next.js's optional image optimiser, which the admin panel does not use.
