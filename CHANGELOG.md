# Changelog

All notable changes to this project are listed here. Versions follow [Semantic Versioning](https://semver.org/).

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
