# How it works

A plain-English tour of the system, written phase by phase. Each section says what the part does and why it is built that way.

## Phase 0: proving the risky parts

Before building anything, six small throwaway scripts in `spikes/` checked the assumptions most likely to be wrong. Real output is in [DECISIONS.md](DECISIONS.md).

- **Keyword search inside the vector database.** Qdrant can turn raw text into BM25 keyword vectors itself, both when a chunk is stored and when a question is asked. So the system gets meaning-based search ("dense" vectors) and exact-word search (BM25) from one database, and an exact code like `ERR-4012` is found even when the meaning-based search misses it.
- **Keeping customers apart.** All projects share one collection. Every search carries a filter on `projectId`, both in each sub-search and in the final merge. With two near-identical projects, 24 searches returned nothing from the other project.
- **Reading documents.** Docling turns PDF, Word, PowerPoint and images into headings, paragraphs and tables. Word and PowerPoint take milliseconds. PDFs take about 2 seconds a page, and scanned images about 16 seconds because of OCR (reading text from pixels). Loading Docling's models takes about 15 seconds, so the parser stays running instead of starting fresh for each file. A watchdog kills it if one file takes over 5 minutes.
- **Reranking.** A small cross-encoder model re-scores the 40 best search results against the question in about 0.4 seconds. It reads the question and passage together, so it judges relevance better than the first search did.
- **Streaming and stopping.** Answers stream to the visitor word by word over Server-Sent Events. When the visitor closes the page, the server cancels the model call, so nobody pays for words no one will read.
- **Sign-in.** Better Auth stores users and sessions through Prisma in PostgreSQL. Google sign-in is the default. Email and password sign-in is turned on only for local use without Google keys.

## Phase 1: foundation

- **One repository, many parts.** pnpm workspaces hold the apps (API, worker, admin panel, widget) and shared packages. `packages/core` is pure logic with no network calls, so it is quick to test. Only `packages/ai` talks to AI providers, and only `packages/search` will talk to Qdrant.
- **Configuration is checked at startup.** Every setting is described once in a Zod schema. If anything required is missing, the API prints every problem and stops, rather than running with a made-up default. In production it also refuses fake AI and the test login.
- **Sign-in.** Better Auth handles Google sign-in and, for local use without Google keys, email and password. Sessions are cookies. The admin panel forwards `/api/auth` and `/v1` to the API, so the browser only ever talks to one address.
- **Projects and keys.** An owner creates projects and API keys. A key is shown once. The database keeps only its SHA-256 fingerprint, so a database leak does not leak usable keys. Publishable keys (`pk_`) are for the website widget, secret keys (`sk_`) for servers.
- **Data separation.** Every project query goes through shared repository functions that always filter by owner or project. Asking for someone else's project gives the same `404` as asking for one that does not exist, so nobody can even confirm it exists.
- **Errors** all look the same: `{ "error": { "code", "message", "requestId" } }`. The request id also appears in the logs, so a user's error report can be matched to a log line.
- **Offline mode.** With `AI_PROVIDER=fake`, embeddings come from hashed words, the reranker counts shared words, and the "LLM" quotes the first source with a `[1]` citation (or says `NO_ANSWER` when there are no sources). The real streaming and embedding code runs unchanged on top of these fakes.
- **Tests.** Unit tests run in milliseconds. Integration tests start real PostgreSQL (and later Valkey and Qdrant) in throwaway Docker containers with Testcontainers, apply the migrations, and test through real HTTP.
