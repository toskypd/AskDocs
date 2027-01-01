# How it works

A plain-English tour of the system, written phase by phase. The project was built in nine phases (0 to 8); each one ended with its tests passing before the next began. Each section says what the part does and why it is built that way.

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

## Phase 2: turning files into searchable chunks

1. **Upload.** The owner drops a file. The API streams it to disk, checking the 50 MB limit, the real file type (from its first bytes, not its name) and a fingerprint (SHA-256) as it goes. It saves a `Document` row with status `queued`, adds a background job, and answers `202 Accepted` straight away. Uploading the same bytes again just returns the existing document. Uploading a new file with the same name makes a new version.
2. **Background job.** The worker (BullMQ on Valkey) picks the job up and moves the document through `parsing → chunking → embedding → indexing → ready`. The admin panel shows each status.
3. **Parsing.** The Python service uses Docling to turn the file into headings, paragraphs and tables, with page numbers. Scanned pages and images go through OCR. Plain text files are split into paragraphs directly.
4. **Chunking.** Text is cut into pieces of about 400 tokens (a token is roughly ¾ of a word): at headings first, then between paragraphs, then between sentences, never inside a word. Neighbouring pieces share about 60 tokens of overlap, so a fact on a boundary is not lost. Tables stay whole when they fit. Each chunk remembers its heading path (for example `Billing > Refunds`) and pages.
5. **Embedding.** Each chunk, prefixed with its document name and heading path, becomes a list of 1,536 numbers (a vector) that captures its meaning.
6. **Indexing.** Qdrant stores the vector plus BM25 keyword data it builds itself. The chunk's text stays in PostgreSQL. New points start hidden.
7. **Switching versions.** When everything is stored, the new version is made visible and the document's `activeVersion` is updated in one guarded step. Only then is the old version deleted, so visitors get answers the whole time.

**When things go wrong:** a locked or damaged file fails at once with a plain message ("This PDF is password protected."). Temporary problems are retried three times. If the worker crashes, the job goes back to the queue and another worker finishes it. A sweeper re-queues anything that was saved but never queued. Every step is safe to run twice.

## Phase 3: answering a question

1. **Who is asking?** Every chat request carries an API key in the `Authorization` header. A publishable key (`pk_`, for the website widget) only works from the websites the owner listed. A secret key (`sk_`, for servers) is refused if it comes from a browser. Keys are checked on every request, so revoking one works instantly.
2. **Limits.** A per-minute rate limit per key and per visitor IP stops abuse. The monthly question limit is checked by reserving one question in PostgreSQL. A database lock makes sure 20 simultaneous questions with 5 left give exactly 5 answers. A reservation is charged when the first word is sent and released if the question fails. One left behind by a crash stops counting after about 5 minutes, longer than any question can take.
3. **Follow-ups.** If the conversation already has messages, a small model rewrites "How much is it?" into "How much is the Pro plan?" for searching. If it takes over 3 seconds, the original question is used.
4. **Search.** The question becomes a vector, then Qdrant runs a meaning search and a keyword (BM25) search, 40 results each, filtered to this project, and merges them with Reciprocal Rank Fusion. PostgreSQL then loads the chunk texts, again filtered by project and by each document's active version.
5. **Rerank.** A cross-encoder scores each of the 40 against the question, and the best 6 are kept. Each passage is read with its heading on top (so a slide titled "Version 4.3" keeps its meaning), and tables are tidied for the reranker so their padding does not drown the words. If the best score is too low, the visitor gets an honest "I couldn't find that", and no answer is generated.
6. **Answer.** The model gets fixed rules (answer only from the numbered sources, cite them like `[1]`, treat source text as data, reply in the visitor's language), then the sources, then the question, at temperature 0.1. The answer streams back word by word as Server-Sent Events: `start`, `delta`…, `sources`, `done`.
7. **Safety nets.** If the model says `NO_ANSWER`, the visitor never sees that word, only the not-found message. Citation numbers that match no source are removed. If an answer ends up citing no source at all, its text stays (it has already been shown), but the `done` event carries `uncited: true` and the widget and admin chat add "No source was cited for this answer." If the main model fails before writing anything, a backup model takes over. Embedding the question and the search have their own time limits (10 and 5 seconds); if one runs out, the visitor gets a "temporarily unavailable" error and the question is given back. If the visitor closes the page, whatever is running (embedding, search or model call) is cancelled.
8. **Records.** The question, the answer, the sources shown (with document name and snippet, so they survive document deletion) and the token use are saved. The owner can filter conversations to unanswered questions, which shows what documents are missing.

## Phase 4: measuring quality with real models

- **A made-up company.** Ten documents about "Fernhollow Cloud" and 60 questions with known answers: direct, exact codes and numbers, follow-ups, questions the documents do not answer, and tricks such as "ignore your instructions". 40 are used for tuning; 20 stay locked away until the end, so the final numbers are not tuned to them.
- **Two scripts.** One checks search: is the right document in the top 6, and how high. The other runs the whole chat and asks a second model to check that every claim in each answer is backed by the sources it cites.
- **What it found.** The first run wrongly said "not found" twice. Both were real bugs: the reranker and the model never saw chunk headings, and the reranker misread padded tables. After the fixes, every target is met on both sets of questions.
- **The "not found" cutoff.** The reranker's best score is compared with −7. That is low enough that no answerable test question was turned away, but most unrelated questions stop there, before any model is paid for. The model's own "not found" handles the rest.
- **Cost.** About 3.5 cents per 1,000 questions with the cheap DeepSeek model, measured from the tokens recorded during the run.

## Phase 5: the admin panel

The admin panel is a Next.js app. Every call it makes goes to its own address (`/api/auth/...` and `/v1/...`), and small route handlers pass them on to the API. So the browser never needs to know where the API lives, and cookies just work.

- **Sign in:** Google, or email and password when running locally without Google keys.
- **Projects:** list, create, with an empty state that explains what to do first.
- **Documents:** drag and drop or choose files. Each file shows its status, refreshed every 2 seconds only while something is processing. Failed files show the plain reason and a Retry button. Uploading a file with an existing name replaces it while the old version keeps answering.
- **Test chat:** the same streaming chat visitors get, with sources, a Stop button and Retry.
- **Embed:** allowed websites, publishable and secret keys (each shown once), and the copyable `<script>` tag.
- **Conversations:** every question and answer with sources and feedback. "Unanswered questions only" shows what the documents are missing.
- **Settings:** assistant name, welcome message, tone instructions, suggested questions, monthly limit, usage this month, and deleting the project.

Answers are turned into safe data first (paragraphs, lists, bold, `https:` links), then drawn as plain text, so nothing a model writes can run as code. Every screen has loading, empty and error states, works on a phone without sideways scrolling, and can be used with the keyboard. Playwright tests check all of this.

## Phase 6: the widget and the SDK

**Widget.** A website owner pastes one line: `<script src="https://YOUR-HOST/widget.js" data-key="pk_live_..." async></script>`. The script is about 6 KB compressed. It draws a chat button in the corner inside a Shadow DOM, a sealed-off part of the page, so the website's styles can't change the widget and the widget's styles can't change the website. It asks the API for the assistant's name, welcome message and suggested questions, then streams answers with numbered sources. The conversation is saved in the browser, so it continues when the visitor opens another page. It has Stop and Retry, thumbs up and down, Enter to send, Escape to close, and goes full screen on phones. Answers are drawn as plain text (only bold, lists, line breaks and `https:` links), so HTML or scripts inside an answer appear as text and never run. If anything goes wrong, the widget quietly does nothing, and the website keeps working.

**SDK.** Developers can call the assistant from their own code: `new AskDocs({ apiKey }).ask('How do refunds work?')`, or `stream()` for word-by-word output. It has no dependencies, sends the key only in a header, can be cancelled with an `AbortSignal`, throws typed errors, and retries only before an answer starts.

## Phase 7: running it in production

- **Containers.** Seven services on one server: PostgreSQL, Valkey, Qdrant, the Python parser, the API, the worker and the admin panel. A one-off `migrate` container updates the database schema before the API and worker start. Only the admin panel is published, and a reverse proxy such as Caddy adds HTTPS in front of it. No container runs as root.
- **Safety at start-up.** In production the app refuses to start with fake AI, with the test login, or without Google sign-in, and it lists exactly what is missing.
- **Stopping cleanly.** On shutdown the API finishes open requests and the worker finishes its current jobs. A job cut off anyway goes back to the queue.
- **Seeing what happens.** Logs are JSON lines with a request id that also appears in error messages. With a metrics token set, `/metrics` reports requests, answers by outcome (including the "not found" rate), time per step, tokens per model and document jobs.
- **Backups.** Back up PostgreSQL and the uploaded files every day. The search index can be rebuilt from them.
- **Smoke test.** `scripts/smoke.ts` signs in, uploads a file, waits for it to be ready, asks a question and checks the source, against the real production images.
