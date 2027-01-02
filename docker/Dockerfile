# Production images for the API, the worker and the admin panel.
#   docker build -f docker/Dockerfile --target server -t askdocs-server .   (API and worker)
#   docker build -f docker/Dockerfile --target web    -t askdocs-web .
# docs-ai has its own Dockerfile in services/docs-ai.

FROM node:24.24.0-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1 CI=1
RUN npm install -g pnpm@12.31.0 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Install with the lockfile only first, so dependency layers are cached.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/widget/package.json apps/widget/
COPY apps/demo/package.json apps/demo/
COPY packages/ai/package.json packages/ai/
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/db/prisma packages/db/prisma
COPY packages/db/prisma.config.ts packages/db/
COPY packages/search/package.json packages/search/
COPY packages/sdk/package.json packages/sdk/
COPY packages/storage/package.json packages/storage/
COPY packages/testkit/package.json packages/testkit/
COPY evals/package.json evals/
COPY examples/node-sdk/package.json examples/node-sdk/
RUN pnpm install --frozen-lockfile && pnpm --filter @askdocs/db generate

FROM deps AS build
COPY . .
RUN pnpm --filter @askdocs/db generate \
 && pnpm --filter @askdocs/widget build \
 && pnpm --filter @askdocs/web build

# API and worker: TypeScript runs directly on Node 24, so the image is the pruned source tree.
FROM base AS server-deps
COPY --from=deps /app /app
RUN pnpm install --frozen-lockfile --prod --filter @askdocs/api... --filter @askdocs/worker... \
 && pnpm --filter @askdocs/db generate

FROM base AS server
ENV NODE_ENV=production
COPY --from=server-deps /app/node_modules ./node_modules
COPY --from=server-deps /app/packages ./packages
COPY --from=server-deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=server-deps /app/apps/worker/node_modules ./apps/worker/node_modules
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY --from=server-deps /app/packages/db/src/generated ./packages/db/src/generated
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
COPY --from=build /app/apps/widget/dist ./apps/widget/dist
RUN mkdir -p /data/files && chown -R node:node /data
USER node
ENV STORAGE_LOCAL_DIR=/data/files PORT=4000
EXPOSE 4000
# Default: the API. The worker uses the same image: `node apps/worker/src/main.ts`.
CMD ["node", "apps/api/src/server.ts"]

# Admin panel: Next.js standalone output.
FROM node:24.24.0-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
