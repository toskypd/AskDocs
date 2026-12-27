# Contributing

Thanks for helping. This project is small on purpose, so please open an issue before a large change.

## Set up

Follow the quick start in [README.md](README.md). You need Node.js 24.15 or newer, pnpm 12, Docker, and (for the Python service) [uv](https://docs.astral.sh/uv/).

Turn on the secret-scan hook once per clone. It needs [Gitleaks](https://github.com/gitleaks/gitleaks) on your `PATH`:

```bash
git config core.hooksPath .githooks
```

## Before you open a pull request

```bash
pnpm check              # Biome, type check, licence check
pnpm test               # unit tests
pnpm test:integration   # needs Docker
pnpm test:python        # Python service
pnpm test:e2e           # Playwright
```

- Never weaken or delete a test to make it pass. Fix the code, or explain in the pull request why the test is wrong.
- Record important design choices in [docs/DECISIONS.md](docs/DECISIONS.md): what, why, and what was rejected.
- New dependencies must be MIT, Apache-2.0, BSD or ISC licensed. `pnpm licenses:check` enforces this. AI models count too: check the model licence.
- Test documents must be made up and free to share. Never commit real company documents.
- Do not add tracking or usage reporting of any kind.

## Commit messages

Short and clear, in the imperative: "Add retry for failed documents".
