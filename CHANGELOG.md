# Changelog

All notable changes to this project are listed here. Versions follow [Semantic Versioning](https://semver.org/).

## [0.2.0] - 2027-01-02

Try it without installing anything, or from ready-made images.

### Added

- A demo page on GitHub Pages, https://toskypd.github.io/AskDocs/, with no server. It replays recorded answers from one real run of all 60 test questions (2027-01-02), with their sources, the time each answer took and the judge's reason for any miss. It says near the top that these are recorded answers, not a live AI, and a question that is not saved is never answered. It loads only its own files.
- `docker-compose.try.yml`: try AskDocs on your computer from ready-made images, with no Node.js, pnpm or parser build. The sample documents are processed before `docker compose up -d --wait` returns. Local trial only: every port is bound to 127.0.0.1.
- Ready-made images on GitHub Container Registry for amd64 and arm64: `ghcr.io/toskypd/askdocs-server`, `askdocs-web` and `askdocs-docs-ai`. The Images workflow builds each architecture on its own runner and tests the trial stack before publishing. Started by hand, it is a dry run that publishes nothing.
- Offline mode is now said on screen, in the admin panel and in the widget.
- "Use demo login" on the sign-in page, only when the server itself reports offline mode.
- The answer eval records each answer as the model wrote it and flags a citation of a source that was not offered, or a spacing problem.

### Fixed

- A first trial start with a wrong OpenRouter key no longer blocks the trial. The next start processes the failed samples again, and the trial says "OpenRouter rejected your key. Check OPENROUTER_API_KEY in .env and run the command again." without printing the key.
- The widget now shows the visitor's question on the right and the answer on the left. Before, both sat on the left.

## [0.1.0] - 2026-12-31

First public release.

### Added

- Upload PDF, Word, PowerPoint, HTML, Markdown, text and image files. They are parsed into headings, paragraphs and tables (with OCR for scans), split into chunks and indexed for both meaning-based and keyword search.
- Chat that answers only from the uploaded documents, cites its sources with a short preview, marks an answer that cites no source, and says "I couldn't find that" when the documents do not hold the answer.
- Hybrid search (vectors and BM25 in Qdrant), reranking with a local cross-encoder, and a "not found" cutoff measured on the test set.
- Admin panel: projects, documents, test chat, conversation history with an "unanswered" filter, settings, embed code and API keys.
- Embeddable chat widget (Shadow DOM, works on any website on the allowed list) and a TypeScript SDK.
- Offline mode with fake AI models, so the whole flow runs without any paid key.
- Answer-quality evaluation on a small made-up test set (10 documents, 60 questions), with results in `docs/EVAL_RESULTS.md`.
- Security: per-project isolation, hashed API keys, allowed websites for widget keys, rate limits, a monthly question quota per project, `ALLOWED_EMAILS` for admin sign-in, per-owner limits, and limits on oversized or hostile files.
- Docker Compose files for local development and for a single production server, with a deployment guide.
- Prometheus metrics (behind a token) for requests by route, answers by outcome, time per step, tokens and document jobs.
