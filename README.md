# DocChat

Upload your documents and get a chat assistant that answers only from them, shows its sources, and says so when it does not know.

> Work in progress. The full README (demo, measured search quality, costs, known limits) is written in the final phase.

## Quick start (no paid keys)

```bash
pnpm install
cp .env.example .env        # then fill in DOCS_AI_TOKEN and BETTER_AUTH_SECRET (see comments)
docker compose up -d
pnpm db:migrate
pnpm db:seed
pnpm dev
```

## Licence

[MIT](LICENSE)
