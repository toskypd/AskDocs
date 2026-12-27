# Decisions

Each entry: what was decided, why, and what was rejected. Phase 0 entries record real spike output.

## Toolchain (2026-12-26)

- Node.js 24.24.0 via `fnm`, pnpm 12.31.0, uv 0.14.0, Gitleaks 8.30.1, all installed per user (no sudo).
- Rejected: system Node 18 (below the required 24.15).

## Owner decisions (2026-12-26)

- Commits use the repo-local identity `Pankaj Kumar <pankajdogra829@gmail.com>`. The licence names Pankaj Kumar.
- Queue server: **Valkey 8** (BSD-3) instead of Redis 8 (AGPLv3 / RSALv2 / SSPL). BullMQ and `ioredis` work with it unchanged, and the variable stays `REDIS_URL`. Rejected: Redis 8 (licence outside MIT/Apache/BSD/ISC), Redis 7.2 (last BSD release, no longer updated).
- Email and password sign-in is allowed, but only when Google keys are not set and `NODE_ENV` is not `production`. Why: a stranger must be able to run the demo without creating Google OAuth credentials. Rejected: Google-only sign-in (blocks the 10-minute no-keys demo).

## Phase 0 results

| # | Check | Status |
| --- | --- | --- |
| 1 | Qdrant builds `bm25` vectors on the server | **Pass** |
| 2 | Hybrid query and project filter with two projects | **Pass** |
| 3 | Docling parses PDF, DOCX, PPTX and PNG in Docker | **Pass** (slow OCR, see notes) |
| 4 | Reranker scores 40 passages | **Pass** |
| 5 | AI SDK stream through Express; disconnect stops it | **Pass** |
| 6 | Better Auth with Prisma 7.10.1 and Express 5 | **Pass** |

### 4. Reranker (`spikes/rerank/spike.py`)

FastEmbed 0.10 `TextCrossEncoder`, model `Xenova/ms-marco-MiniLM-L-6-v2`, Python 3.13, CPU (14 cores).

```text
model=Xenova/ms-marco-MiniLM-L-6-v2 passages=40 load=31.14s
rerank 40 times (s): [0.421, 0.419, 0.409, 0.415, 0.414] median: 0.415
top3: [(0, 6.69), (35, -11.34), (24, -11.34)]
peak RSS MB: 299
PASS
```

Decision: keep this as the default reranker. 0.415 s for 40 passages is well under the 2 s budget. The first load (31 s) includes the model download, so the Python service must load the model at startup and `/health` must report not-ready until it has.

### 5. Streaming through Express (`spikes/stream/spike.mjs`)

`ai` 7.1.20, `express` 5.3.0. A mock model emits 100 deltas, one every 50 ms. The client reads 5 SSE deltas, then disconnects.

```text
client received deltas: 5
{ producedAtAbortPlus1s: 5, producedPlus2s: 5, modelSawAbort: true, of: 100 }
PASS: abort stops the model
```

Decision: the API passes an `AbortController` signal to `streamText` and aborts on `res.on('close')` when the response has not finished. The provider receives the abort, so no more tokens are generated or billed.

### 1 and 2. Qdrant BM25 and hybrid search (`spikes/qdrant/spike.mjs`)

Server `qdrant/qdrant:v1.21.0`, client `@qdrant/js-client-rest` 1.21.0. The collection and query code from the spec was used unchanged. Two projects with near-identical documents, plus one inactive point.

```text
points after double upsert: 7 (expected 7)
stored bm25 sparse vector: { indices: 12, values: [ 1.6391152, 1.6391152, 1.6391152 ] }
tenant check: 24 searches, leaks or inactive hits: 0
bm25 projA "ERR-4012" top: Error ERR-4012 means the upload exceeded the 50 MB size limit in project alpha.
hybrid projA "ERR-4012" top: Error ERR-4012 means the upload exceeded the 50 MB size limit in project alpha.
hybrid projB "refund" top: Refunds on the Pro plan are available within 14 days. Contact billing for beta refunds.
hybrid projB "ERR-4012" (absent in B) returns only B: true
PASS
```

Decisions:
- The server builds BM25 vectors from `{ text, model: 'qdrant/bm25' }` on upsert and at query time. The FastEmbed fallback is not needed. Rejected: computing sparse vectors in the Python service (more moving parts for no gain).
- Deterministic UUID point ids make a repeated upsert overwrite instead of duplicating (7 points after two upserts of 7).
- The project and `active` filter holds in dense, BM25 and hybrid modes (24 searches, 0 leaks).

### 6. Better Auth with Prisma and Express (`spikes/auth/spike.ts`)

`better-auth` 1.7.32, `prisma`, `@prisma/client` and `@prisma/adapter-pg` all 7.10.1, `express` 5.3.0, `postgres:17.12-alpine`.

```text
sign-up status: 200
sign-in wrong password status: 401
sign-in status: 200 session cookie set: true
/me with cookie: 200 { email: 'owner@example.com' }
/me without cookie: 401
google authorize url host: accounts.google.com
db rows: { users: 1, sessions: 2, accounts: 1 }
PASS
```

Decisions:
- Prisma 7 uses `prisma.config.ts` for the database URL, the `prisma-client` generator with an explicit output folder, and `PrismaPg` as the driver adapter.
- Mount Better Auth with `app.all('/api/auth/*splat', toNodeHandler(auth))` **before** `express.json()`. Express 5 needs the named `*splat` wildcard.
- Node 24 runs the generated TypeScript client directly (type stripping), so the spike needed no build step. The real apps still type-check with `tsc`.

### 3. Docling in Docker (`spikes/docling/`)

Image: `python:3.13-slim`, CPU-only PyTorch, `docling[rapidocr]==2.159.2`, models downloaded at build time (`layout tableformer rapidocr`). Size 4.23 GB. Every run used `--network none`.

One file per fresh process (`parse.py`, cold start each time):

```text
sample.pdf  24.18s  3 pages  section_header 3, text 3        peak RSS 1344 MB
sample.docx  0.06s           section_header 1, text 1, table 1  peak RSS 383 MB
sample.pptx  0.05s  2 pages  title 2, list_item 2            peak RSS 379 MB
scan.png    23.48s  1 page   text 3 ("Opening hours | Monday to Friday, 9am to 5pm. | Closed on public holidays.")  peak RSS 1585 MB
```

Same process, models kept loaded (`warm.py`):

```text
cold sample.pdf: 21.59s, 3 pages
warm sample.pdf: 6.29s, 3 pages
first-ocr scan.png: 16.76s, 1 pages
warm-ocr scan.png: 15.80s, 1 pages
peak RSS MB: 1827
```

Stability: three back-to-back runs of that script all finished (71–75 s, 4 of 4 conversions each).

Problems found and fixed:
1. Without `onnxruntime`, RapidOCR fell back to its PyTorch backend. That backend downloaded models at parse time (the first PDF took 187 s) and then could not load its own checkpoint (`UnpicklingError`, `weights_only`), so the PNG crashed. Fix: install `docling[rapidocr]` and set `RapidOcrOptions(backend="onnxruntime")`.
2. With `HF_HUB_OFFLINE=1`, Docling still looked up the layout model on the Hugging Face Hub unless `artifacts_path` pointed at the downloaded models. Fix: always set `artifacts_path`. The service then needs no network.
3. Two runs with unusual settings (`profile_pipeline_timings`; OCR switched off for an image) hung at 0% CPU and never returned. We use neither setting, but it shows a parse can hang. The watchdog is required, not optional.

Observations:
- OCR costs about 16 s per image whatever the `scale` (3.0, 2.0 and 1.5 all took about 15.8 s, with identical text). Scanned documents will be slow but correct. Revisit in phase 2 if test files show it matters.
- Text PDFs cost about 2.1 s per page warm. Model loading costs about 15 s, so the service must **not** start a new process per file.
- A table drawn without ruling lines kept its text ("Plan Price Starter $9 Pro $29") but was not detected as a table. Phase 2 tests a ruled table.

Decisions:
- The Python service keeps one **long-lived parse worker process** with models loaded. Each parse has a 5-minute watchdog. On timeout or crash the worker is killed and restarted, and the job fails with a temporary error so BullMQ retries it.
- The docs-ai container gets a 3 GB memory limit (measured peak 1.8 GB).
- Models are baked into the image and `HF_HUB_OFFLINE=1` is set. Parsing never touches the network.
- Rejected: one process per file (adds about 15 s of model loading to every document); the RapidOCR PyTorch backend (broken checkpoint load, runtime downloads).

### Phase 0 conclusion

All six checks pass. No fallback is needed for BM25. Changes to the original plan: Valkey instead of Redis, a warm parse worker with a watchdog, and ONNX OCR.

## Phase 1: foundation

- **TypeScript runs directly on Node 24** (native type stripping) for the API, worker and packages, with no build step. `erasableSyntaxOnly` forbids syntax Node cannot strip (enums, parameter properties), and `tsc` only type-checks. Why: one less build to break, and stack traces point at the real files. Rejected: `tsc` emit or a bundler for server code (extra step, source maps). The SDK and widget are still built, because they ship to other people.
- **The admin panel proxies `/api/auth` and `/v1` to the API**, so the browser talks to one origin. Better Auth's `baseURL` is `APP_URL`. Owner routes need no CORS at all, which is stricter than an allow-list. Rejected: cross-origin cookies between two hosts (needs CORS with credentials and `SameSite=None`).
- **IDs are UUID v7** (time-ordered, so indexes stay compact). Chunk ids are UUID v5 from document id, version and index, and the Qdrant point id is the same value, so re-running a job overwrites rather than duplicates.
- **`Document.latestVersion` added** next to `activeVersion`. Visitors are answered from `activeVersion`, while a newer upload processes as `latestVersion`. Uploading a file with an existing file name in the same project replaces that document (test 13).
- **Project deletion** marks the row deleted at once (so it vanishes from every query), then a purge removes vectors, files and rows. The purge is safe to run twice.
- **API keys:** `pk_live_` / `sk_live_` plus 32 random base-62 characters (about 190 bits). Only the SHA-256 hash and a 12-character display prefix are stored.
- **Config:** a single Zod schema for every variable. Empty strings count as missing. Startup prints every problem at once and exits. In production it also refuses `AI_PROVIDER=fake`, `E2E_TEST_LOGIN=true` and a missing Google client.
- **Test-only login** (`POST /v1/test-login`) is mounted only when `E2E_TEST_LOGIN=true` and `NODE_ENV` is not production. It signs in with a password derived from the auth secret, so it needs no extra stored secret.
- **Fakes are built on the AI SDK's own mock models** (`MockLanguageModelV4`, `MockEmbeddingModelV4`), so fake and live mode run the same `streamText`/`embedMany` code. Found while testing: in AI SDK 7, aborting ends `textStream` quietly instead of throwing.
- **Licence check** uses pnpm's built-in `pnpm licenses list`, so no extra dependency. Two documented exceptions, both never shipped: `elkjs` (EPL-2.0, inside Prisma Studio) and `lightningcss` (MPL-2.0, Vite's CSS tool).
- **pnpm 12 blocks dependency install scripts.** Only `prisma` and `@prisma/engines` are allowed (`allowBuilds` in `pnpm-workspace.yaml`), to fetch the migration engine.
- **Request logs** record method, path (never the query string), status and time, plus the request id. Pino redacts authorization and cookie headers.
- **Admin panel port:** the default stays 3000 as in the spec. Port 3000 was taken on the build machine, so the local `.env` (not committed) uses 3100.
- Libraries added beyond the spec's list, all permissive: `busboy` (streaming uploads), `@testcontainers/postgresql` and `@testcontainers/qdrant` (tests), `@ai-sdk/provider` (types for the fakes).
