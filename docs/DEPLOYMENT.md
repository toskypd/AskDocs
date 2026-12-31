# Deploying on one server

This guide runs the whole product on a single Linux server with Docker Compose. It has been tested from the production images (see "Smoke test" below), but **you are responsible for your own server, backups and security updates.**

## What you need

- A Linux server with **4 CPU cores, 8 GB RAM and 40 GB disk** or more. The document parser alone can use up to 3 GB while reading a large PDF.
- Docker with the Compose plugin.
- A domain name pointing at the server, for HTTPS.
- A Google OAuth client (sign-in) and an OpenRouter API key (answers, rewriting and embeddings). Production refuses to start without them; fake AI and email sign-in are for local use only.

## 1. Configure

```bash
git clone <your fork> askdocs && cd askdocs
cp .env.example .env
```

Edit `.env`:

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_URL` | `https://chat.example.com` (the public address) |
| `API_URL` | the same as `APP_URL` (the admin panel proxies the API) |
| `POSTGRES_PASSWORD`, `VALKEY_PASSWORD`, `QDRANT_API_KEY` | long random values: `openssl rand -hex 24` each. Valkey and Qdrant are only reachable inside Docker, but the passwords stop another compromised container from reading or changing them |
| `DOCS_AI_TOKEN`, `BETTER_AUTH_SECRET` | `openssl rand -hex 32` each |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from Google Cloud Console. Authorised redirect URI: `https://chat.example.com/api/auth/callback/google` |
| `ALLOWED_EMAILS` | who may sign in, comma separated: emails and/or whole domains, for example `me@example.com,@mycompany.com`. Required: without it any Google account could sign up and spend your AI budget. Removing someone takes effect on their next request |
| `AI_PROVIDER` | `live` |
| `OPENROUTER_API_KEY` | your OpenRouter key (answers, rewriting and embeddings) |
| `OPENAI_API_KEY` | optional; sends embeddings to OpenAI directly |
| `CHAT_MODEL`, `CHAT_FALLBACK_MODELS`, `REWRITE_MODEL` | OpenRouter model ids, for example `deepseek/deepseek-v4.1-flash` |
| `MIN_RERANK_SCORE` | optional; the default reranker has a measured built-in cutoff of −7 (`docs/EVAL_RESULTS.md`). Set it for another `RERANK_MODEL`, from your own `pnpm eval:retrieval` run |
| `METRICS_TOKEN` | optional; enables `/metrics` |

`DATABASE_URL`, `REDIS_URL`, `QDRANT_URL` and `DOCS_AI_URL` are set by `docker-compose.prod.yml` for the containers; leave the `.env` values as they are.

## 2. Start

```bash
docker compose -f docker-compose.prod.yml --env-file .env up -d --build
docker compose -f docker-compose.prod.yml ps
```

The first build takes 10 to 20 minutes (the parser image downloads its models). Database migrations run automatically in the one-off `migrate` service before the API and worker start. Only the admin panel is published, on `127.0.0.1:3000`.

## 3. HTTPS

Put a reverse proxy in front. With [Caddy](https://caddyserver.com) (automatic certificates), the whole `Caddyfile` is:

```
chat.example.com {
  reverse_proxy 127.0.0.1:3000 {
    flush_interval -1   # stream answers immediately
  }
}
```

Visitors' websites then embed `<script src="https://chat.example.com/widget.js" data-key="pk_live_..." async></script>`.

**The proxy must set `X-Forwarded-For`.** The per-visitor rate limit uses the visitor's IP address, which the app reads from that header (the admin panel only listens on `127.0.0.1`, so every request comes through your proxy). Caddy replaces any value the visitor sent with the real address, which is what you want. With nginx, use `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` (the app takes the address your proxy added, not the visitor's own entry). Do not expose port 3000 directly or use a proxy that passes the header through unchanged: visitors could then fake their address and dodge the per-IP limit (the per-key limit and the monthly quota still apply).

## 4. Check it

```bash
curl -s https://chat.example.com/login -o /dev/null -w '%{http_code}\n'          # 200
docker compose -f docker-compose.prod.yml exec api node -e "fetch('http://127.0.0.1:4000/readyz').then(r=>r.json()).then(console.log)"
```

`/readyz` checks PostgreSQL, Valkey, Qdrant and the parser.

## Smoke test

Before a real deployment you can try the production images on any machine, with the offline fakes and the test-only login (never use this overlay for a real deployment):

```bash
cp .env.example .env.smoke   # fill in the two secrets, POSTGRES_PASSWORD, VALKEY_PASSWORD and QDRANT_API_KEY; leave AI keys empty
ENV_FILE=.env.smoke docker compose -f docker-compose.prod.yml -f docker-compose.smoke.yml up -d --build --wait
node scripts/smoke.ts http://localhost:3000
```

It signs in, creates a project, uploads a file, waits until it is ready, asks a question with an API key and checks the widget script. On a real deployment, run `SMOKE_SK_KEY=sk_live_... node scripts/smoke.ts https://chat.example.com` to ask one question with a real key.

## Logs and metrics

- Logs are JSON on standard output: `docker compose -f docker-compose.prod.yml logs -f api worker`. Every API log line carries `requestId`; it is also returned in the `X-Request-Id` header and in every error body, so a user's error report can be matched to a log line. Keys, cookies, questions and document text are not logged at the normal level.
- With `METRICS_TOKEN` set, `GET /metrics` on the API (`Authorization: Bearer <token>`) and on the worker's port 4091 return Prometheus text: requests by route template and status (anything that matched no route is counted as `unmatched`, so scanners cannot add series), answers by outcome (answered, uncited, not found, small talk, failed, cancelled), time per step, tokens per model, document jobs and time per processing step. The "not found" rate is `askdocs_chat_answers_total{outcome="not_found"}` divided by all answers. `outcome="uncited"` counts answers the model wrote without citing any source; a rising count is worth a look.

## Backups

What matters, in order:

1. **PostgreSQL**: users, projects, keys, documents, chunks, chats, usage. Back it up daily:
   ```bash
   docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U askdocs -Fc askdocs > backups/askdocs-$(date +%F).dump
   ```
2. **Uploaded files** (the `files` volume, or your S3 bucket):
   ```bash
   docker run --rm -v askdocs-prod_files:/data -v "$PWD/backups":/backup alpine tar czf /backup/files-$(date +%F).tgz -C /data .
   ```
3. **Qdrant** can be rebuilt from PostgreSQL and the files by re-processing documents, so its backup is optional. Qdrant's own snapshot API is the faster way to restore large collections.
4. **Valkey** holds only the queue and rate-limit counters. Losing it loses queued jobs, which the worker's sweeper re-queues from PostgreSQL within minutes.

Copy backups off the server. **Test a restore** before you need one:

```bash
docker compose -f docker-compose.prod.yml exec -T postgres pg_restore -U askdocs -d askdocs --clean --if-exists < backups/askdocs-YYYY-MM-DD.dump
```

## Upgrades

```bash
git pull
docker compose -f docker-compose.prod.yml --env-file .env up -d --build
```

Migrations run first. The API and worker stop cleanly on `SIGTERM`: the API finishes open requests (up to 15 seconds) and the worker finishes its current jobs (up to 60 seconds); an interrupted job is picked up again automatically.

Changing `EMBEDDING_MODEL` or `EMBEDDING_DIMENSIONS` uses a new Qdrant collection; upload documents again afterwards (an identical file is processed again when it is missing from the new collection).
