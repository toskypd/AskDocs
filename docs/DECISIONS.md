# Decisions

Each entry: what was decided, why, and what was rejected. Phase 0 entries record real spike output.

## Toolchain (2026-12-26)

- Node.js 24.24.0 via `fnm`, pnpm 12.31.0, uv 0.14.0, Gitleaks 8.30.1, all installed per user (no sudo).
- Rejected: system Node 18 (below the required 24.15).

## Phase 0 results

| # | Check | Status |
| --- | --- | --- |
| 1 | Qdrant builds `bm25` vectors on the server | Blocked: Docker access |
| 2 | Hybrid query and project filter with two projects | Blocked: Docker access |
| 3 | Docling parses PDF, DOCX, PPTX and PNG in Docker | Blocked: Docker access |
| 4 | Reranker scores 40 passages | **Pass** |
| 5 | AI SDK stream through Express; disconnect stops it | **Pass** |
| 6 | Better Auth with Prisma 7.10.1 and Express 5 | Blocked: Docker access (needs PostgreSQL) |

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
