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

Server `qdrant/qdrant:v1.21.0`, client `@qdrant/js-client-rest` 1.21.0. The planned collection and query code was used unchanged. Two projects with near-identical documents, plus one inactive point.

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
- **Licence check** uses pnpm's built-in `pnpm licenses list`, so no extra dependency. Documented exceptions, listed in `scripts/check-licenses.ts`: `elkjs` (EPL-2.0, inside Prisma Studio) and `lightningcss` with its platform binary (MPL-2.0, a build tool), neither shipped; and `caniuse-lite` (CC-BY-4.0 browser data used by Next.js, attributed in THIRD_PARTY_NOTICES.md).
- **pnpm 12 blocks dependency install scripts.** Only `prisma` and `@prisma/engines` are allowed (`allowBuilds` in `pnpm-workspace.yaml`), to fetch the migration engine.
- **Request logs** record method, path (never the query string), status and time, plus the request id. Pino redacts authorization and cookie headers.
- **Admin panel port:** the default stays 3000. Port 3000 was taken on the build machine, so the local `.env` (not committed) uses 3100.
- Libraries added beyond the planned list, all permissive: `busboy` (streaming uploads), `@testcontainers/postgresql` and `@testcontainers/qdrant` (tests), `@ai-sdk/provider` (types for the fakes).

## Phase 2: document processing

- **Upload streams to a temp file on the storage disk** (busboy). The size limit, SHA-256 hash, first 64 KB (for the type check) and a UTF-8 check all happen while streaming, so the file is never in memory. The temp file is then renamed into place. Rejected: buffering in memory (50 MB × concurrent uploads), multer (writes first, checks later).
- **File type from magic bytes:** PDF, PNG and JPEG by signature. DOCX and PPTX are ZIP archives told apart by the `word/` or `ppt/` entry names. HTML, Markdown and TXT have no signature, so they are accepted by extension plus a strict UTF-8 check with no NUL bytes. A binary renamed to `.pdf` or `.txt` is rejected.
- **Storage keys use ids only:** `projects/{projectId}/documents/{documentId}/v{version}`. The local driver also checks that the resolved path stays inside the root. Single files are deleted by exact key, because an S3 prefix of `…/v1` would also match `v10`.
- **Same file name means replace; same content means duplicate.** Uploading identical bytes returns the existing document (`200`, `duplicate: true`). Uploading a different file with an existing name creates version N+1, and the old version keeps answering until N+1 is ready.
- **Version switch order:** write new points inactive → mark them active (old version still active too) → set `activeVersion` in PostgreSQL only if this is still the newest upload → delete old points, chunk rows and files. Retrieval keeps only chunks whose version equals the document's `activeVersion`, so during the moment both versions are active in Qdrant, visitors see exactly one. If a newer upload arrives mid-processing, the older run deletes only what it created.
- **Idempotency:** chunk ids (and point ids) are UUID v5 of document, version and index. Chunk rows for a version are deleted, then inserted with `skipDuplicates`, so two overlapping runs of the same job (possible when a stalled job is retried while a slow worker is still going) both succeed with identical rows. Test 2 runs the job twice concurrently.
- **Failures:** the Python service returns 4xx for file problems (locked, damaged, unsupported) and 5xx/504 for temporary ones. The worker turns 4xx into a BullMQ `UnrecoverableError` and marks the document failed at once with the service's message. Temporary errors get 3 attempts with exponential backoff (5 s, 10 s). After the last attempt, the owner sees "Processing failed after several attempts. Use Retry to try again."
- **Crash recovery:** BullMQ moves a job whose worker died back to the queue after its lock expires (60 s by default; the crash test uses 4 s). The sweeper runs every minute. It re-queues documents saved as `queued` over 2 minutes ago with no job (crash between the database write and the enqueue), and documents stuck mid-processing for 15 minutes with no job (lost queue data).
- **Chunker details:** heading path from a heading stack. Paragraphs are packed to about 400 tokens, and one paragraph may stay whole up to 600. Overlap is whole trailing sentences up to 60 tokens, never across headings and never from tables. Tables over 600 tokens split by rows with the header repeated. Running headers and footers are dropped only when the same short line (digits ignored) is the first or last line on at least half the pages (minimum 3). Docling already removes headers and footers it labels, so this is a backstop. The dropped counts are logged at info level and the text only at debug.
- **Parse service:** one warm worker process (spawn) per container, with a watchdog that kills it and starts a new one after 5 minutes or a crash. The uploaded name is used only for its extension, never as a path. Rerank models come from an allow-list (the default MiniLM and the BGE int8 multilingual model), so a request cannot trigger an arbitrary download. `jina-reranker-v2` is excluded for its licence.
- **Docling and small tables:** found in testing (outside Docker, with fonts available), a 2-column × 3-row table was read as plain lines, while a 4-column × 4-row table was detected and kept as Markdown. The words of small tables are still kept. Listed in known limits.
- **New packages:** `packages/storage` (local disk and S3, with `@aws-sdk/client-s3`, Apache-2.0) and `packages/testkit` (Testcontainers helpers and a fake parse server for fast pipeline tests). The real parser is tested separately with the built image.
- **System fonts in the docs-ai image (bug found by the real-parser test).** In the slim image, a PDF table without ruling lines came back as loose paragraphs, while the same file parsed correctly outside Docker. The model files (same SHA-256) and library versions were identical, and removing the ONNX layout model changed nothing. The cause was fonts: many PDFs use standard fonts without embedding them, and with no system fonts the page image the layout model sees contains no text. Installing `fonts-liberation` and `fonts-dejavu-core` fixed every variant tested (borderless, ruled, directly under a paragraph). Phase 0's "table without lines not detected" result came from this same missing-fonts image.

## Phase 3: chat API

- **Order of checks:** key → website/key kind → rate limit → reserve one question (with a PostgreSQL advisory lock per project) → only then is the SSE response opened. So "limit reached" is a normal `429` JSON error, never half a stream. Small talk ("hi", "thanks", whole short messages only) is answered without search and never reserves.
- **Usage idempotency key** is the request's `X-Request-Id` (kept when the client sends a valid one), scoped by project. A retry with the same id finds its existing record: a released record is reserved again, a charged one is not charged twice. Charging happens on the first visible text, including the "not found" message (search was used). Anything that fails or is cancelled before that is released.
- **Model fallback before the first text only:** the chat route reads each model's stream until its first `text-delta`. An error before that moves to the next model (main + up to 2 backups). After that, a failure sends an `error` event and marks the message `failed`.
- **NO_ANSWER holdback:** `AnswerStreamFilter` buffers the first characters until they cannot be the start of `NO_ANSWER`. The same filter holds an unfinished `[12` until it closes and drops citation numbers with no matching source. Sources are sent after the text, and only the cited ones, keeping their numbers.
- **Cancellation:** `res.on('close')` aborts the model call. Found in testing: AI SDK 7 ends `fullStream` quietly on abort, so the service checks the signal after the loop and marks the message `cancelled`.
- **Rate limits:** fixed one-minute windows in Redis (Valkey), 120 per key and, for publishable (widget) keys, 20 per IP per project. Secret keys are limited per key only, because a customer's backend sends all of its users' questions from one IP. **If Redis is down, requests are allowed and the failure is logged.** The monthly quota in PostgreSQL still caps cost, and a cache outage should not take chat down. Rejected: failing closed (a Valkey restart would block every visitor).
- **Publishable keys require an allowed `Origin`.** No Origin (a script) or a different one gives `403 ORIGIN_NOT_ALLOWED`. Secret keys are refused when an `Origin` header is present (`403 SECRET_KEY_IN_BROWSER`). Preflight `OPTIONS` answers for any origin, because the real request does the check.
- **Owner test chat** (`POST /v1/projects/:id/chat`, session cookie) uses the same pipeline with `source: admin`, so the admin panel needs no API key. This route was not in the original route plan, but the "Test chat" screen needs it.
- **"Not found" gate:** applied only when reranking succeeded, because search scores (RRF) are on a different scale. Fake mode uses 0.34 (share of question words found). Live mode with the default reranker uses −7, measured in phase 4 (see below); other rerankers have no gate until `MIN_RERANK_SCORE` is set.
- **Prompt:** the rules come first and can't be changed. The owner's custom instructions sit inside `<owner_preferences>` and may change tone only. Each source is `<source number document page>`, and any `<source>` or `</source>` inside the text is escaped so a document cannot fake a tag. The model sees the last 6 completed messages and the visitor's own words. The rewritten follow-up is used only for search.

## Phase 5: admin panel

- **Phase order note:** Phase 4 needs the owner's API keys. While waiting for them, phases 5 and 6 (which don't depend on Phase 4's numbers) went ahead with the offline fakes. Phase 4's real-model results get filled in as soon as the keys are available.
- **Proxy as route handlers, not rewrites.** `app/api/auth/[...all]`, `app/v1/[...path]` and `app/widget.js` forward to `API_URL` at request time. Next.js rewrites are baked in at build time, which would force one image per API address. The proxy streams request and response bodies (uploads and SSE pass straight through), copies every `Set-Cookie`, and passes the browser's abort signal on, so closing the tab still cancels the model call.
- **Client components with a small `useData` hook** for loading, error and polling state. Document status polls every 2 seconds, only while a document is processing. Rejected: a data-fetching library (one more dependency for five screens).
- **Shared safe formatter** (`@askdocs/sdk/format`) turns answers into data (paragraphs, lists, bold, `https:` links, citations). Both the admin panel (React) and the widget (DOM) render it as text nodes. Model output is never inserted as HTML.
- **Shared SSE parser** (`@askdocs/sdk/sse`) is used by the admin test chat, the widget and the SDK. It is tested with an event split at every byte position and fed one byte at a time.
- **SDK workspace exports point at `src`.** `publishConfig.exports` points at `dist` for a future npm release. Found when the admin build could not find a module that had not been compiled yet.
- **Next's built-in type check is off** (`typescript.ignoreBuildErrors`) because type checking runs with `tsc` 7 in `pnpm typecheck`, like every other package.
- **Found by Playwright:** recent Chrome returns a Promise from `scrollIntoView()`, so an arrow function inside `useEffect` returned it, and React showed an error overlay. Effects now always use a block body.
- **Worker health endpoint** (`WORKER_HEALTH_PORT`, optional): used by Playwright to know the worker is up, and by container health checks in production.
- Sign-in page asks `GET /v1/auth-methods` which methods are on, so it shows Google, email or both, and explains that email sign-in is local-only.

## Phase 6: widget and SDK

- **Widget:** plain TypeScript, one IIFE file from Vite, **6.0 KB gzipped** (the build fails above 40 KB). It reuses the SDK client (so the widget and SDK speak the API the same way) and the shared safe formatter. Everything sits in an open Shadow DOM with `:host { all: initial }`. The sample site's deliberately hostile CSS (`* { font-family: Georgia }`, `!important` button styles) is checked in Playwright not to leak in.
- **Never break the host page:** start-up runs in `try/catch` and a rejected promise handler. On failure the widget logs one `console.warn` and does not render. It loads only once per page (`window.__askdocsLoaded`), and storage access is wrapped so private browsing works.
- **Conversation across pages:** `localStorage` (keyed by the key's prefix) keeps the conversation id, visitor id and the last 30 turns. `sessionStorage` remembers whether the panel was open. An answer cut off by navigation is shown as "Stopped".
- **The widget's API address is the origin of its own `<script src>`**, so the embed code needs only `data-key`. The admin panel proxies `/widget.js` and `/v1/chat`, so a website can embed from the panel's address, and the API still sees the website's `Origin` for the allowed-websites check.
- **SDK:** zero dependencies, `fetch` only. Retries cover network errors and `429`/`5xx` before the response starts, with the same `X-Request-Id`, so the usage record is not charged twice. Stream errors become `AskDocsError`. Not published: the npm name is a placeholder.
- **Test-only sample site server** (`e2e/serve-site.ts`) fills the widget's host and key from the query string and remembers them in cookies across pages.

## Phase 7: production readiness

- **Images:** one `server` image for the API and worker (same code, different command), one `web` image (Next.js standalone), and the `docs-ai` image. All run as non-root users (`node` uid 1000; `app` uid 10001 in docs-ai). Every base image is pinned to an exact version. The server image runs TypeScript directly on Node 24, so it is the pruned source tree plus production `node_modules` (1.84 GB, mostly dependencies; listed in known limits). The web image is 352 MB.
- **Migrations** run in a one-off `migrate` service before the API and worker start. Found in the smoke test: running `pnpm` inside the non-root image fails because pnpm tries to write its lockfile, so the Prisma CLI is called directly. `prisma` moved from dev to production dependencies of `@askdocs/db` for this.
- **`.env` comments on their own lines.** Found in the smoke test: `docker run --env-file` does not strip inline `# comments`, unlike Node's `--env-file`, so `STORAGE_DRIVER=local   # local or s3` was read literally.
- **Metrics:** a small in-process registry in `packages/core` rendering Prometheus text (counters and count/sum summaries), with no client library. Exposed at `/metrics` on the API and on the worker's health port, **only when `METRICS_TOKEN` is set and sent as a bearer token**, compared in constant time. Without the token the route answers 404. Request logs and route labels use `originalUrl` (found in testing: mounted routers rewrite `req.path`).
- **Clean shutdown:** the API stops accepting connections, closes idle ones and waits up to 15 seconds. The worker closes BullMQ (waiting for active jobs) with a 60-second limit, and Compose gives it a 70-second stop grace period. Both exit with code 0 (checked in the smoke test).
- **Smoke test** (`scripts/smoke.ts`): runs against the production images through `docker-compose.prod.yml`. Without paid keys it uses an overlay (`docker-compose.smoke.yml`) with fake AI and the test login. It must never be used for a real deployment. With a real deployment, `SMOKE_SK_KEY` runs only a question. Separately checked: the same image with `NODE_ENV=production` refuses to start with fake AI or without Google sign-in.
- **Backups:** PostgreSQL (`pg_dump`) and the files volume are essential. Qdrant can be rebuilt by re-processing documents, and Valkey holds only the queue and counters. See [DEPLOYMENT.md](DEPLOYMENT.md).
- **Rejected:** Kubernetes (out of scope), and a managed queue or vector database (the product must run on one server).

## Phase 8: final check (partial, waiting for real-model keys)

- **Fresh clone following only the README** found three real problems, all fixed: `pnpm db:migrate` did not load the root `.env` (Prisma runs from `packages/db`), Playwright did not read `APP_URL` from `.env`, and the worker's `/metrics` wiring had not fully landed (an edit that silently missed its target). After the fixes, from the fresh clone: `pnpm check` passes, 70 unit, 24 Python, 45 integration and 7 Playwright tests pass. Setup took 2 min 47 s with the parser image already cached. A first build of that image takes 10 to 20 minutes, so the README says the first run takes about 20 minutes.
- **Security review against the security checklist**, item by item: one change. The chat routes' CORS preflight handler answered `OPTIONS` on owner routes too (no credentials header, so not exploitable, but owner routes should never answer CORS). It now answers only `/v1/chat`, `/v1/widget/config` and `/v1/messages/:id/feedback`. A test proves owner-route preflights get no `Access-Control-Allow-Origin`, and fails without the fix. The rate limiter's fail-open behaviour when Valkey is down now has a unit test. Everything else on the checklist was already covered by tests (key kinds, hashing, origin checks, sk-in-browser refusal, startup refusal, 404 for other owners, project deletion) or by design (no user file names in paths, no tools for the model, no secrets logged).
- **History scan:** Gitleaks over the full git history: no leaks. Every commit is authored by `Pankaj Kumar <pankajdogra829@gmail.com>`. No private company names or work email anywhere in history or tracked files. The only secrets on disk are in git-ignored files (`.env`, `.env.smoke`, Next's build cache).
- **Done after keys arrived (2026-12-27):** the Phase 4 real-model run, the 20 held-back questions and the README numbers. The demo GIF followed the same day.

## Embeddings through OpenRouter (owner decision, 2026-12-27)

- **Chosen:** one OpenRouter key covers answers, follow-up rewriting and embeddings. `text-embedding-3-small` is requested as `openai/text-embedding-3-small` through OpenRouter's embeddings endpoint. `OPENAI_API_KEY` became optional: when it is set, embeddings go to OpenAI directly.
- **Why:** the owner wants a single provider account. The model and its vectors are the same either way, so the search collection name is unchanged and switching routes needs no re-indexing.
- **Changed:** live mode now requires only `OPENROUTER_API_KEY` (plus the chat and rewrite models). The env test now checks that requirement; a new unit test checks which route embeddings take.

## Phase 4: real-model evaluation (2026-12-27)

Full numbers in docs/EVAL_RESULTS.md. All pass marks met on the tuning and held-back questions.

- **Reasoning off for answers and rewriting.** DeepSeek V4.1 Flash reasons by default: about 1.6 seconds and 100+ hidden tokens even for a one-word reply, and empty text when the output limit is small. Answers come from given sources, so reasoning adds delay and cost without benefit. `reasoning: { effort: 'none' }` is sent for chat and rewrite models; models without reasoning ignore it.
- **Fixed: headings reach the reranker and the model.** Before, only the body went to them, so a slide "Version 4.3 (June)" with a bare bullet list lost its meaning. Found by the first tuning run (2 of 31 wrongly "not found"). `passageText()` puts the heading above the text; the judge in the eval sees the same text.
- **Fixed: tables compacted for the reranker.** The small cross-encoder dropped a padded Markdown table out of the top 6. `rerankText()` removes divider rows and column padding for the reranker only. The model still gets the full table.
- **Retrieval metric note:** "right source in top 6" checks the document, not the chunk, so it stayed at 100% while the table chunk was missing. The answer eval caught it. Kept as specified, but noted here.
- **"Not found" cutoff −7, not the script's suggestion (−2.346).** Answerable and unanswerable scores overlap. The suggestion would wrongly reject a question the model answers correctly. −7 rejects no answerable question in either split, with a margin of about 3. It stops most unrelated questions before any model call, and leaves the rest to `NO_ANSWER`, which was right 10 of 10. It is the built-in live default for `Xenova/ms-marco-MiniLM-L-6-v2` only, because cross-encoder scores are model-specific.
- **Reranking kept although it does not help ranking here** (MRR 0.965 vs 0.985 without, about 0.7 seconds slower). Its scores have an absolute meaning, which the "not found" gate needs; RRF scores do not. The corpus (50 chunks) is too small to show any ranking benefit.
- **`.env` incident while running:** the OpenRouter key had been pasted into `OPENAI_API_KEY`, and the parser container held an older `DOCS_AI_TOKEN` than `.env`. The key was moved to `OPENROUTER_API_KEY` without printing it, and the parser container was recreated. No code change was needed; the startup checks and the parser's token check behaved as designed.

## Demo GIF (2026-12-27)

- **Recorded from the real app with real models**, not mocked: `scripts/record-demo.ts` (Playwright video) and `scripts/make-demo-gif.sh` (ffmpeg: document processing 6× faster, 960 px, 10 fps, 128-colour palette, 4.8 MB). It uses the made-up Fernhollow documents only.
- **Fixed while recording: source snippets showed raw Markdown tables** (`| Plan | Channels |---|...`) under answers in the admin chat and in the API's `sources` event. `sourceSnippet()` in core now drops divider rows and reads rows as "Team · Email and chat · 1 business day;". The model and the reranker are unaffected.
- The Next.js development badge is hidden in the recording only; production builds do not show it.

## Code review of every file (2026-12-27)

A close read of every file found real bugs, all fixed in one commit with tests where it mattered:

- **Version clean-up race (data loss):** clean-up deleted every version except the finished one, so a newer upload still indexing could lose its points and chunks. Now only older versions are deleted (`deleteVersionsBefore`, `deleteChunksBefore`); a new integration test reproduces the case.
- **No timeout on hung calls in the worker:** BullMQ always passes a signal, so the `signal ?? timeout` fallback never applied. Parse and embedding calls now combine the job signal with a timeout (`AbortSignal.any`).
- **`/metrics` token check could throw:** a string-length check before `timingSafeEqual` (which needs equal byte lengths) let a non-ASCII token crash the worker. Now `tokenMatches()` in core compares bytes; unit-tested.
- **Quota:** a retried request whose reservation had been released was re-reserved without checking the limit. A database error before the answer started left the reservation in place and sent an empty stream; it is now released and an `error` event is sent.
- **History:** the empty placeholder for an answer still streaming could appear in a parallel request's history; it is now skipped.
- **Replace upload:** two identical uploads at once caused a 500 and a stray file; a queue outage caused a 500 although the sweeper would recover. Both now behave like the new-document path.
- **Sweeper skipped stuck documents with a finished job:** if marking a document failed did not work, its failed job (kept in Valkey) made the sweeper skip it forever. A finished job is now removed and the document re-queued; an integration test fails on the old code.
- **Parser start-up crash:** a parse process that died while loading models was never replaced; now it is detected within half a second and restarted. A Python test covers it.
- **Login open redirect:** `?next=` is now limited to same-site paths.
- **Admin chat:** a stream that closed without `done` left the input disabled; it now shows an error.
- **Evals:** the trick-answer check no longer matches ordinary words like "arrive"; the cutoff statistics skip questions whose reranking failed.

Smaller issues found but left for later include: the SDK retries `QUOTA_EXCEEDED`, the widget redraws the whole log on every streamed piece, and BM25 word statistics are shared across projects in one collection.

## Answer quality: section paths, fake mode, previews (2026-12-30)

- **Report:** a Test chat answer began "Velmora Desk Website > About Us Velmora Desk was founded…", copied the passage word for word, and its preview ended mid-word.
- **Root cause:** `.env` had `AI_PROVIDER=fake`, so no LLM ran; the fake copies source 1. It copied the heading path too, because the prompt joined heading and text (`passageText`). Fake mode was only visible as an info-level log field.
- **Prompt:** each source is still one escaped `<source>` block (the prompt-injection structure is unchanged), but its body is now `[n]`, `Source:`, `Section:` (heading path) and `Content:` (text only). The heading stays in the embedding/keyword text and the reranker text, where it helps retrieval. Rejected: removing the heading from answers with a regex (treats the symptom); dropping the `<source>` wrapper for plain `[n]` blocks (a document could fake an extra source).
- **Rules added:** answer directly in your own words; include only what was asked; never repeat section paths or labels; calculate when the sources have the numbers and show the short calculation. `NO_ANSWER` stays as the "I don't know" signal. Eval on all 60 questions with real models: unchanged (100% supported, 44/45 facts, 10/10 correct "not found", 0 wrong "not found", 5/5 tricks).
- **Fake mode:** answers from the `Content:` text only, and the API and worker log a warn-level message at start-up whenever it is active.
- **Previews:** end at the last whole sentence (or table row) that fits; if that leaves under 40% of the limit, at the last whole word plus `...`.
- **Identical re-upload after switching models (2026-12-30):** a document processed in fake mode had no points in the live collection, so it was never found, and re-uploading it only returned "duplicate" (the README's "re-upload after switching" advice did not work). Now an identical upload of a `ready` document with zero points in the collection in use re-queues its current version (`202`, `reprocessed: true`); otherwise it is still a `200` duplicate. Rejected: a new version per re-upload (stores the file twice for no reason); reprocessing every duplicate (wastes parse and embedding costs); re-indexing all documents automatically at start-up (surprise costs, and the owner may switch back).
- **Citations sit on their word (2026-12-30):** answers showed "Ollenquist [1] ." with gaps, from the model's space before `[1]` and the badge's margin and padding. The shared formatter (`packages/sdk/src/format.ts`) now trims whitespace before a citation and before punctuation after it, so the admin panel and the widget both render "Ollenquist¹."; both renderers draw the number as a plain superscript with no margin or padding, with "¹,²" for runs. Done in the formatter, not by rewriting the stored answer, so the API's `answer` text and citation format are unchanged. Browser tests check the whitespace and computed spacing in both UIs.
- **Browser tests force fake AI:** `playwright.config.ts` sets `AI_PROVIDER=fake` for the servers it starts. They compare exact fake answers, and must not spend money when `.env` is set to live.
- **Renamed to AskDocs (2026-12-30):** the project was called DocChat. Everything now uses AskDocs / `askdocs`: the display name, packages (`@askdocs/*`), the SDK (`AskDocs`, `AskDocsError`), the widget's attributes and storage keys, metric names (`askdocs_*`), environment variables (`ASKDOCS_*`), Docker images, compose project names and the local development database (login `askdocs`, volumes `askdocs_*`). A local database created before the rename stays in the old `docchat_*` volumes and is not picked up automatically. Visitors' saved widget conversations (stored under the old key) start fresh.

## Security audit before publishing (2026-12-30)

A read-only audit (secrets in files and full history, names and private data, licences, security, README) found no leaked secrets, private names or licence conflicts. Must-fix items, all fixed:

- **Reused request ids bought free answers.** `X-Request-Id` comes from the client, and a repeat of an answered id was allowed (the `repeat` flag was ignored), so one public widget key plus one id gave unlimited paid answers that counted once. Now an id that is in progress or answered is refused with `409 DUPLICATE_REQUEST`; only a released id (failed before any word) may be retried, within the limit. Rejected: returning the saved answer (more code for a case honest clients never hit, since the SDK does not retry after a response starts).
- **Open sign-up.** Any Google account could sign up and spend the operator's models. New `ALLOWED_EMAILS` (emails and/or `@domains`), required in production: a Better Auth `user.create.before` hook refuses other emails, and the owner middleware re-checks on every request so removals are immediate. Rejected: closing sign-up after the first user (an operator could not add a teammate without a database edit); an invite system (too much for now).
- **`backups/` not ignored.** `DEPLOYMENT.md` writes database dumps there; it is now in `.gitignore`.
- The later-work findings, fixed in the next commit:
  - **Per-owner limits** (all settings with defaults): 50 projects per owner, 1000 documents and 2 GB per project, 200 uploads per owner per hour, 30 admin test-chat questions per owner per minute. Limits return `403 LIMIT_REACHED` (or `429` for rates) before the file is stored. Replacing a document counts only its size change. Rejected: a hard cap on the monthly question limit (owners are now trusted through `ALLOWED_EMAILS`, and the quota is theirs to set).
  - **Parser limits**: PDFs over 500 pages, PowerPoints over 500 slides, and DOCX/PPTX files that unpack to more than 300 MB or 10,000 parts (ZIP bombs) are refused before Docling starts, as permanent `422` errors. Rejected for now: a per-parse memory limit (`RLIMIT_AS`), because PyTorch and ONNX reserve large virtual address ranges and would fail on normal files; the container's 3 GB limit and the worker's crash restart cover runaway memory.
  - **Security headers**: the admin panel sends a Content-Security-Policy (`frame-ancestors 'none'`, only its own origin), `X-Frame-Options: DENY`, `nosniff`, a referrer policy and a permissions policy; the API sends `nosniff`, `DENY` and `no-referrer`. `'unsafe-inline'` scripts are allowed because Next.js hydration uses inline scripts; nonces would need dynamic rendering of every page.
  - **Origin check on owner writes**: owner POST, PATCH and DELETE requests whose `Origin` is not the admin panel's are refused. SameSite cookies do not stop a sibling subdomain, and a multipart upload needs no CORS preflight.
  - **`</sources>` escaping**: source text can no longer close the whole sources block (including spaced variants).
  - **Qdrant and Valkey passwords** in the production compose file (`QDRANT_API_KEY`, `VALKEY_PASSWORD`, required).
  - **`ALLOWED_EMAILS` whenever Google sign-in is set up**, not only in production, so a server started without `NODE_ENV=production` is not open to every Google account.
  - **`X-Forwarded-For`**: documented instead of changed. Next.js keeps a client-sent header and route handlers cannot see the socket address, so the client IP must come from the reverse proxy. The production compose publishes the panel on `127.0.0.1` only; DEPLOYMENT.md explains the Caddy and nginx settings.
  - **Docs**: `corepack enable` in the README; LGPL and GCC-runtime libraries bundled in the parser image listed in THIRD_PARTY_NOTICES.md.
  - **Demo GIF re-recorded** after the rename and citation change (real models, same script). The product name is not on screen in the recording (it starts after sign-in), so the old GIF did not actually show the old name.
  - The local development database login and volumes now use `askdocs` as well (see the rename entry above).

## Fixes before the first public release (2026-12-31)

- **Metrics labels were the requested path.** `askdocs_http_requests_total` used the URL (with UUIDs replaced), so every scanner path such as `/wp-login.php` added a new series. The label is now the matched route template (`/v1/projects/:id/documents`), recorded at the moment the route matches because Express resets `req.baseUrl` before the error handler runs. Anything that matched no route is `unmatched`. Each mounted router is marked with `mountedAt(template)`. Integration test fails on the old code.
- **Answers that cite no source looked like sourced answers.** The text has already streamed, so it is not taken back. Instead `done` gets an optional `uncited: true` (also in the non-streaming JSON and the SDK's `ask()`), the widget and admin chat show "No source was cited for this answer.", the API logs a warning, and the metric outcome is `uncited` instead of `answered`. Greetings, thanks and "not found" replies never carry the flag. Rejected: replacing the text with the not-found message, which would retract words the visitor already read.
- **The eval dropped uncited answers from the total.** "Answer supported by sources" divided by the answers the judge saw, and the judge only saw answers with citations, so an uncited answer disappeared from both sides. Now every answer counts, an uncited one as unsupported, and the report prints how many there were (`evals/lib/score.ts`, unit-tested).
- **Tests added for existing behaviour:** a hung embedding call is aborted by the per-batch time limit (the limits can now be set per pipeline, so the test runs in under a second), and the test chat scrolls only its message box, not the page. The existing "closing the connection stops the LLM call" test was checked by breaking the abort on purpose: it failed, then passed again once restored.
- **The code walkthrough is no longer in the repository.** It was a study guide, not documentation the project needs; `HOW_IT_WORKS.md` and this log cover the design.

## Two more fixes after the first push (2026-12-31)

- **The question embedding and the search had no time limit and ignored a closed connection.** The worker's embedding calls had a limit, but the chat path called `embedTexts` without a signal, and `answerQuestion` did not pass the request's signal to `retrieve()`. A hung embedding provider kept the request open and the question reserved. Now the request's signal reaches both steps, each has its own limit (embedding 10 s, search 5 s, also sent to Qdrant as its server-side timeout), the step gives up even if the call ignores its signal, and running out of time returns `AI_UNAVAILABLE`, which releases the reserved question. Two integration tests through the chat API, both failing on the old code: a hung embedding call times out and releases the question; closing the connection aborts the embedding call.
- **A reservation left by a crash counted until the month ended.** If the API stopped between reserving and charging or releasing, the record stayed `reserved`, and with a small monthly limit a few crashes could block an assistant for weeks. Reservations now stop counting once they are older than the longest possible request plus a margin: rewrite 3 s + embedding 10 s + search 5 s + rerank 2 s + 3 chat models × 60 s = 200 s, plus 2 minutes, so 5 min 20 s (`STALE_RESERVATION_MS` in core). The chat service now tries at most 3 models itself, so that bound holds whatever is configured. The record is not changed, so a slow answer can still be charged. Age is measured from a new `reservedAt` column (migration `20261231180000_usage_reserved_at`; existing rows copy `createdAt`), set on every reservation, because a retried request reuses its old record and `createdAt` would make it look stale at once. Rejected: a sweeper that releases old reservations, which would need a job and could release one whose answer is still about to be charged. Tests: a crashed reservation holds the slot until the bound and then stops counting (fails on the old code), and a retried request is aged from its latest reservation.
- Still as before: a reservation left by a crash keeps its request id, so retrying that exact id is refused as a duplicate. A new request id works.

## Recorded demo page, and a new eval run (2027-01-02)

- **The demo page replays one real run, not a live AI.** GitHub Pages serves only static files, so there is no server to answer new questions and no key to protect. All 60 questions were asked once with live models (`pnpm eval:answers --split all --demo-out apps/demo/data/answers.json`, commit `66ddb57`, $0.0102) and the page replays those answers exactly, with their sources, the time each took, and the judge's reason for any miss. It was not re-run for a better score. The page says near the top that these are recorded answers from a real run on that date, not a live AI, and a search for a question that is not saved says so instead of answering. Rejected: a hosted live demo (it needs a paid server and a key that strangers could spend) and hand-picked answers (the page would no longer show what the test measured).
- **The run checks the model's raw output.** The eval now records each answer before citation clean-up and flags a citation of a source that was not offered, any change made by the clean-up, and spacing problems. This run had none. Six answers put the citation after the full stop; the widget draws it with no gap, so they were published as written.
- **This run used the citation clean-up without the fix in pull request #6**, which was not merged yet. It made no difference here, because no answer cited a missing source, so the clean-up changed nothing.
- **Pages workflow**: runs only by hand and only from `main`, uses no secrets, the build job can only read the code, only the deploy job can write to Pages (with the short-lived token GitHub Pages requires), and every action is pinned to a commit hash. `configure-pages` was removed because its output was not used.
- **Eval harness finding, not fixed here**: `evals/lib/setup.ts` skips corpus documents that are already "ready", even when they were indexed with the other embedding model, so a live run after a fake one on the same database would search an empty index. This run used a fresh database. Worth fixing the same way as `try-samples.ts` (re-index when the current index has no points for the document).
