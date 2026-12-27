# DocChat

Upload your documents and get a chat assistant for your website that answers only from them, shows its sources, and says so when it does not know.

<!-- Demo GIF: recorded after the real-model run; see "Known limits". -->

## Search quality

Measured on a made-up company's 10 documents and 60 test questions (40 for tuning, 20 held back). Full method and results: [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md).

| Setup | Right source in top 6 | Mean reciprocal rank | Average time |
| --- | --- | --- | --- |
| Vector search only | _pending real-model run_ | | |
| Vector and keyword search | _pending real-model run_ | | |
| Vector, keyword and reranking | _pending real-model run_ | | |

> These numbers need real embeddings and models, which cost money, so they are produced by `pnpm eval:retrieval` and `pnpm eval:answers` with your own keys. They have not been run yet for this release, and no numbers are shown until they have.

## Quick start (no paid keys)

You need **Node.js 24.15+**, **pnpm 12**, and **Docker** with the Compose plugin. Everything runs offline with fake AI models.

Measured from a fresh clone: about 3 minutes of setup plus a **one-time 10 to 20 minute build** of the parser image (it downloads its models, 4.4 GB). So the first run is closer to 20 minutes than 10; later runs start in seconds.

```bash
git clone <this repository> docchat && cd docchat
pnpm install
cp .env.example .env
# Fill in the two required secrets:
sed -i "s|^DOCS_AI_TOKEN=|DOCS_AI_TOKEN=$(openssl rand -hex 32)|; s|^BETTER_AUTH_SECRET=|BETTER_AUTH_SECRET=$(openssl rand -hex 32)|" .env
docker compose up -d --build --wait   # first run builds the parser image: ~10 minutes, 4 GB
pnpm db:migrate
pnpm db:seed
pnpm --filter @docchat/widget build
pnpm dev
```

Open <http://localhost:3000>, sign in as `demo@example.com` / `demo-password` (created by `db:seed`; email sign-in only exists locally without Google keys), upload a PDF on the **Documents** tab, and ask about it on **Test chat**.

In fake mode, answers quote the best-matching passage with a `[1]` citation, so you can see the whole flow (upload, processing, search, streaming, sources) without any AI account. Real answers need real models (below).

To try the widget on a sample website: create a publishable key on **Embed**, add `http://localhost:5180` under Allowed websites, then run `node e2e/serve-site.ts 5180` and open `http://localhost:5180/?host=http://localhost:3000&key=pk_live_...`.

If port 3000 is taken, change `APP_URL` in `.env` (for example `http://localhost:3100`); `pnpm dev` uses its port.

## Using real models

Set in `.env`:

```bash
AI_PROVIDER=live
OPENROUTER_API_KEY=sk-or-...     # answers, follow-up rewriting and embeddings
CHAT_MODEL=deepseek/deepseek-v4.1-flash
CHAT_FALLBACK_MODELS=anthropic/claude-haiku-5.5
REWRITE_MODEL=deepseek/deepseek-v4.1-flash
MIN_RERANK_SCORE=               # from your own `pnpm eval:retrieval` run
```

One OpenRouter key is enough: embeddings (`text-embedding-3-small` by default) also go through OpenRouter. Set `OPENAI_API_KEY` as well only if you want embeddings sent to OpenAI directly; the vectors are the same either way. Pick any current models on [OpenRouter](https://openrouter.ai/models). Re-upload documents after switching, because real embeddings use a different search collection than the fakes.

**Cost per 1,000 questions:** _pending the measured run_. It will be worked out from the token use recorded during `pnpm eval:answers` (every answer's input and output tokens are saved). For a rough idea before measuring: one question sends about 3,000 input tokens (instructions plus up to 4,000 tokens of sources) and gets up to 800 back.

## Architecture

```mermaid
flowchart LR
  subgraph Browsers
    O[Owner: admin panel] 
    V[Visitor: widget on a website]
  end
  D[Developer: SDK] --> API
  O --> WEB[Next.js admin panel<br/>proxies /api/auth and /v1] --> API
  V --> WEB
  API[Express API] --> PG[(PostgreSQL<br/>users, docs, chunks, chats, usage)]
  API --> VK[(Valkey<br/>queue, rate limits)]
  API --> QD[(Qdrant<br/>dense + BM25 vectors)]
  API --> LLM[LLM and embedding providers]
  API --> PY
  VK --> WK[Worker: BullMQ]
  WK --> PY[Python docs-ai<br/>Docling parsing, reranking]
  WK --> QD
  WK --> PG
  WK --> FS[(File storage<br/>local disk or S3)]
  API --> FS
```

| Part | What it does |
| --- | --- |
| `apps/api` | Express 5 API: sign-in (Better Auth), projects, keys, uploads, chat with SSE streaming |
| `apps/worker` | Background processing: parse → chunk → embed → index → switch version |
| `apps/web` | Next.js admin panel |
| `apps/widget` | Embeddable chat widget, plain TypeScript, ~6 KB gzipped |
| `services/docs-ai` | Python: Docling parsing with OCR, FastEmbed cross-encoder reranking |
| `packages/*` | `core` (pure logic: chunking, prompts, citations), `db`, `search`, `ai`, `contracts`, `storage`, `sdk` |

## How it works, and why

- [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md): every step in plain English.
- [docs/DECISIONS.md](docs/DECISIONS.md): what was chosen, why, what was rejected, and the problems found while building.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): running it on one server with Docker Compose, backups and upgrades.
- [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md): how answer quality is measured.

In short: files are parsed into headings, paragraphs and tables, cut into ~400-token chunks, and stored as both meaning vectors and keyword (BM25) vectors. A question is searched both ways, the results are merged and reranked by a cross-encoder, and the best six go to the model with strict rules: answer only from these sources, cite them, say `NO_ANSWER` otherwise. Visitors see the answer stream in with its sources, or an honest "I couldn't find that".

## Tests

```bash
pnpm check              # Biome, type check, licence check
pnpm test               # unit tests
pnpm test:integration   # real PostgreSQL, Valkey, Qdrant in Docker (Testcontainers)
pnpm test:python        # parser and reranker
pnpm test:e2e           # Playwright: owner and visitor journeys (needs `docker compose up` and `pnpm db:migrate`)
pnpm eval:retrieval     # search quality (real models for meaningful numbers)
pnpm eval:answers       # answer quality with a judge model
```

The integration test that runs every file type through the real parser needs the parser image: `pnpm docs-ai:build`.

## Known limits

- **Quality numbers are not measured yet** for this release (see above). The pipeline, tests and evaluation scripts are complete, but the real-model run is still to do. `MIN_RERANK_SCORE` has no default for real models until it is set from that run; until then "not found" relies on the model saying `NO_ANSWER`.
- **English first.** The default reranker is English. For other languages set `RERANK_MODEL=BAAI/bge-reranker-v2-m3-int8`. The built-in "not found" and greeting replies are in English.
- **Scanned pages are slow:** OCR takes about 16 seconds per image on a CPU. Text PDFs take about 2 seconds per page.
- **Very small tables** (for example 2 columns × 3 rows) in PDFs can come out as plain lines; their words are still searchable.
- **One parse at a time per parser container.** Scale by running more `docs-ai` containers behind the worker.
- **The server image is large** (about 1.8 GB) because it ships the TypeScript source and production dependencies as they are; the parser image is about 4.4 GB because it includes its models.
- **S3 storage is implemented but not covered by automated tests**; local disk is.
- **Per-IP rate limits depend on the reverse proxy** setting `X-Forwarded-For` (Caddy does). Per-key limits and the monthly quota always apply.
- **No payments, team roles, website crawling or voice.** Out of scope for version 1.
- **The SDK is not on npm**; the package name is a placeholder.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Third-party licences, including AI models, are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Licence

[MIT](LICENSE) © 2026 Pankaj Kumar
