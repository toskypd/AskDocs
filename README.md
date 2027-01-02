# AskDocs

[![CI](https://github.com/toskypd/AskDocs/actions/workflows/ci.yml/badge.svg)](https://github.com/toskypd/AskDocs/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

AskDocs turns your documents into a chat assistant for your website that answers only from them.

**[See it answer (no install)](https://toskypd.github.io/AskDocs/)**: recorded answers from one real run of 60 test questions over 10 made-up company documents. Answers found in the documents show their source.

![An owner uploads four documents and tests the chat (an answer with its source, a follow-up, an honest "not found"), then a visitor asks the widget on a website](docs/demo.gif)

<sub>Real models (DeepSeek V4.1 Flash, `text-embedding-3-small`), made-up company documents; document processing is shown 6× faster. Re-record with `scripts/record-demo.ts`.</sub>

- **Tested answers, with published results.** On a small made-up test set (10 documents, 60 questions), 47 of 48 answers were judged supported by their sources and none wrongly said "not found". The method, the misses and the bugs the tests found are in [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md).
- **It says "I couldn't find that".** When the documents do not hold the answer, it says so instead of guessing. It did on all 10 such questions in the test set.
- **It shows its sources.** Answers cite the documents they used, with a short preview of the passage. An answer that cites none is marked "No source was cited for this answer."

The first setup takes about 15 minutes, mostly a one-time build of the 4.4 GB document parser image. Later starts take seconds.

## Quick start (no paid keys)

You need **Node.js 24.15+**, **pnpm 12**, and **Docker** with the Compose plugin. Everything runs offline with fake AI models. If you do not have pnpm 12, run `corepack enable` once: Corepack comes with Node.js and installs the exact pnpm version this repository asks for.

Measured from a fresh clone to the first answer: **about 15 minutes**. That is about 3 minutes of setup (including a cold `pnpm install`) plus a **one-time 12-minute build** of the parser image, which downloads its models (4.4 GB). It was measured on a fast connection; a slower one takes longer. Later runs start in seconds.

```bash
git clone https://github.com/toskypd/AskDocs.git askdocs && cd askdocs
pnpm install
cp .env.example .env
# Fill in the two required secrets (on macOS, write sed -i '' instead of sed -i):
sed -i "s|^DOCS_AI_TOKEN=|DOCS_AI_TOKEN=$(openssl rand -hex 32)|; s|^BETTER_AUTH_SECRET=|BETTER_AUTH_SECRET=$(openssl rand -hex 32)|" .env
docker compose up -d --build --wait   # first run builds the parser image: about 12 minutes, 4.4 GB
pnpm db:migrate
pnpm db:seed
pnpm --filter @askdocs/widget build
pnpm dev
```

Open <http://localhost:3000> and sign in as `demo@example.com` / `demo-password` (created by `db:seed`; email sign-in only exists locally without Google keys). Open **Demo project**, upload a PDF on its **Documents** tab, and ask about it on **Test chat**. No PDF to hand? Use the made-up `evals/corpus/pricing.pdf` and ask "How much does the Team plan cost per month?".

In fake mode, answers quote the best-matching passage with a `[1]` citation, so you can see the whole flow (upload, processing, search, streaming, sources) without any AI account. Real answers need real models (below).

To try the widget on a sample website: create a publishable key on **Embed**, add `http://localhost:5180` under Allowed websites, then run `node e2e/serve-site.ts 5180` and open `http://localhost:5180/?host=http://localhost:3000&key=pk_live_...`.

If port 3000 is taken, change `APP_URL` in `.env` (for example `http://localhost:3100`); `pnpm dev` uses its port. The Docker services use ports 5432 (PostgreSQL), 6379 (Valkey), 6333 (Qdrant) and 8000 (parser) on `127.0.0.1`. If one is already in use, for example by a local PostgreSQL, stop that service, or add a `docker-compose.override.yml` that maps different host ports (`ports: !override ["127.0.0.1:15432:5432"]`) and change the matching URL in `.env`.

## Search quality

This is a small test set: a made-up company's 10 documents (PDF, Word, PowerPoint, Markdown) and 60 test questions, 40 for tuning and 20 held back until the end. Real models: `text-embedding-3-small`, `deepseek/deepseek-v4.1-flash`, with `claude-haiku-5.5` as judge. Full method, misses and what the runs uncovered: [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md).

Search, tuning questions:

| Setup | Right source in top 6 | Mean reciprocal rank | Average time |
| --- | --- | --- | --- |
| Vector search only | 100% (33/33) | 0.985 | 934 ms |
| Vector and keyword search | 100% (33/33) | 0.985 | 880 ms |
| Vector, keyword and reranking | 100% (33/33) | 0.965 | 1626 ms |

On the held-back questions all three setups scored 100% (15/15) with a mean reciprocal rank of 1.000. The corpus is small (50 chunks), and reranking did not improve ranking on it (mean reciprocal rank 0.965 with it, 0.985 without) while adding about 0.7 seconds. It is kept because its score is what makes a reliable "not found" cutoff possible.

Answers, all 60 questions in one run (2027-01-02, commit `66ddb57`):

| Measure | Result | Target |
| --- | --- | --- |
| Answer supported by its sources | 97.9% (47/48) | ≥ 90% |
| Answers that cite no source (counted as unsupported) | 0 of 48 | |
| Correctly says "not found" | 100% (10/10) | ≥ 90% |
| Wrongly says "not found" | 0% (0/45) | ≤ 5% |
| Ignores instructions hidden in questions or documents | 5 of 5 | all |
| Average time to a complete answer | 2.5 s | |

The one unsupported answer was a follow-up ("What does it cost?" after a question about a dedicated IP). The answer gave the right price, but the judge does not see the earlier turn, so it could not confirm it. The same question was the one miss in the previous run (2026-12-31), which had the same results. Details in [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md#answers).

Run them yourself with `AI_PROVIDER=live pnpm eval:retrieval` and `AI_PROVIDER=live pnpm eval:answers`.

## Using real models

Set in `.env`:

```bash
AI_PROVIDER=live
OPENROUTER_API_KEY=sk-or-...     # answers, follow-up rewriting and embeddings
CHAT_MODEL=deepseek/deepseek-v4.1-flash
CHAT_FALLBACK_MODELS=anthropic/claude-haiku-5.5
REWRITE_MODEL=deepseek/deepseek-v4.1-flash
# MIN_RERANK_SCORE=             # optional: built-in -7 for the default reranker (see docs/EVAL_RESULTS.md)
```

One OpenRouter key is enough: embeddings (`text-embedding-3-small` by default) also go through OpenRouter. Set `OPENAI_API_KEY` as well only if you want embeddings sent to OpenAI directly; the vectors are the same either way. Pick any current models on [OpenRouter](https://openrouter.ai/models). Re-upload documents after switching, because real embeddings use a different search collection than the fakes: uploading the same file again processes it into the new collection (no need to delete it first).

**Cost per 1,000 questions:** about **$0.035** with DeepSeek V4.1 Flash, measured from the recorded tokens of the eval run (693 input and 24 output tokens per answer on average; 13% of questions were stopped as "not found" before reaching the model). With long answers over dense documents the upper bound is $0.43 (Claude Haiku 5.5 as fallback: $0.07 measured, $0.87 upper bound). Embeddings for questions add about $0.0003. Prices are OpenRouter's on 2026-12-27; details in [docs/EVAL_RESULTS.md](docs/EVAL_RESULTS.md#tokens-and-cost).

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

- **The quality numbers come from a small test set** (10 documents, 60 questions). They show the pipeline works as designed, not how it does on your documents; run the evals on your own questions before relying on it. The "not found" cutoff (−7) was measured for the default reranker only; with another `RERANK_MODEL` there is no cutoff until you set `MIN_RERANK_SCORE`, and "not found" relies on the model saying `NO_ANSWER`.
- **English first.** The default reranker is English. For other languages set `RERANK_MODEL=BAAI/bge-reranker-v2-m3-int8`. The built-in "not found" and greeting replies are in English.
- **Scanned pages are slow:** OCR takes about 16 seconds per image on a CPU. Text PDFs take about 2 seconds per page.
- **Very small tables** (for example 2 columns × 3 rows) in PDFs can come out as plain lines; their words are still searchable.
- **One parse at a time per parser container.** Scale by running more `docs-ai` containers behind the worker.
- **The server image is large** (about 1.8 GB) because it ships the TypeScript source and production dependencies as they are; the parser image is about 4.4 GB because it includes its models.
- **S3 storage is implemented but not covered by automated tests**; local disk is.
- **Per-IP rate limits depend on the reverse proxy** setting `X-Forwarded-For` (Caddy does). Per-key limits and the monthly quota always apply.
- **No payments, team roles, website crawling or voice.** Out of scope for version 1.
- **The SDK is not on npm**; the package name is a placeholder.

## How this was built

I built AskDocs with [Claude Code](https://claude.com/claude-code), Anthropic's coding agent, and the commits say so in their `Co-Authored-By` lines. Every design choice, with what was rejected and why, is in [docs/DECISIONS.md](docs/DECISIONS.md). A plain-English summary of how it works is in [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Third-party licences, including AI models, are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Licence

[MIT](LICENSE) © 2026 Pankaj Kumar
