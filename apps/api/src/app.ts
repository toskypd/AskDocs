import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AiClients } from '@askdocs/ai';
import { DEMO_LOGIN, type DocumentJobData, emailSignInEnabled, type ServerEnv } from '@askdocs/contracts';
import { type AppMetrics, tokenMatches } from '@askdocs/core';
import type { Db } from '@askdocs/db';
import type { SearchIndex } from '@askdocs/search';
import type { FileStorage } from '@askdocs/storage';
import { toNodeHandler } from 'better-auth/node';
import type { Queue } from 'bullmq';
import express, { type Express } from 'express';
import type { Redis } from 'ioredis';
import type { Auth } from './auth.ts';
import type { Logger } from './logger.ts';
import { errorHandler, notFound } from './middleware/errors.ts';
import { requireOwner, sameOriginWrites } from './middleware/owner.ts';
import { mountedAt, requestContext } from './middleware/request.ts';
import { chatRoutes, ownerChatRoutes } from './routes/chat.ts';
import { documentRoutes } from './routes/documents.ts';
import { healthRoutes } from './routes/health.ts';
import { projectRoutes } from './routes/projects.ts';
import { testLoginRoutes } from './routes/test-login.ts';

export interface AppDeps {
  env: ServerEnv;
  db: Db;
  auth: Auth;
  logger: Logger;
  search: SearchIndex;
  storage: FileStorage;
  queue: Queue<DocumentJobData>;
  redis: Redis;
  ai: AiClients;
  metrics: AppMetrics;
  /** Named readiness checks for /readyz. */
  readiness: Record<string, () => Promise<boolean>>;
  /** Removes everything a deleted project owned. Must be safe to run twice. */
  purgeProject(projectId: string): Promise<void>;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(requestContext(deps.logger, deps.metrics));
  // Basic hardening for every response; nothing the API serves is meant to be framed or sniffed.
  app.use((_req, res, next) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'no-referrer');
    next();
  });

  // Prometheus metrics, only when METRICS_TOKEN is set, and only with that token.
  app.get('/metrics', (req, res) => {
    const token = deps.env.METRICS_TOKEN;
    const given = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '')?.[1] ?? '';
    if (!tokenMatches(given, token)) {
      res.status(404).end();
      return;
    }
    res.type('text/plain; version=0.0.4').send(deps.metrics.registry.render());
  });

  app.use(healthRoutes(deps));

  // The embeddable widget (built by apps/widget). Short cache so updates reach websites quickly.
  const widgetFile = resolve(
    process.env.WIDGET_FILE ?? resolve(import.meta.dirname, '../../widget/dist/widget.js'),
  );
  app.get('/widget.js', (_req, res) => {
    if (!existsSync(widgetFile)) {
      res.status(404).type('text/plain').send('Widget not built. Run: pnpm --filter @askdocs/widget build');
      return;
    }
    res.setHeader('cache-control', 'public, max-age=300');
    res.setHeader('cross-origin-resource-policy', 'cross-origin');
    res.sendFile(widgetFile, { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
  });

  // Better Auth reads the raw body itself, so it is mounted before the JSON parser.
  app.all('/api/auth/*splat', toNodeHandler(deps.auth));

  // Chat routes accept requests from allowed websites (CORS), so they get their own preflight handling.
  app.use('/v1', mountedAt('/v1'), express.json({ limit: '32kb' }), chatRoutes(deps));
  app.use(express.json({ limit: '100kb' }));

  // Lets the sign-in page show only the methods that are turned on.
  app.get('/v1/auth-methods', async (_req, res) => {
    const offline = deps.ai.provider === 'fake';
    // The demo password is public: offer it only when this server runs offline, outside production, with
    // email sign-in on and the demo account actually created (db:seed or docker-compose.try.yml).
    const demoLogin =
      offline &&
      deps.env.NODE_ENV !== 'production' &&
      emailSignInEnabled(deps.env) &&
      Boolean(await deps.db.user.findUnique({ where: { email: DEMO_LOGIN.email }, select: { id: true } }));
    res.json({
      google: Boolean(deps.env.GOOGLE_CLIENT_ID),
      email: emailSignInEnabled(deps.env),
      testLogin: deps.env.E2E_TEST_LOGIN && deps.env.NODE_ENV !== 'production',
      productName: deps.env.PRODUCT_NAME,
      // Offline mode: the admin panel says on every page that answers are quoted, not written by an AI.
      offline,
      ...(demoLogin && { demoLogin: DEMO_LOGIN }),
    });
  });

  if (deps.env.E2E_TEST_LOGIN && deps.env.NODE_ENV !== 'production') {
    app.use('/v1/test-login', mountedAt('/v1/test-login'), testLoginRoutes(deps));
  }

  const owner = [sameOriginWrites(deps.env.APP_URL), requireOwner(deps.auth, deps.env.ALLOWED_EMAILS)];
  app.use('/v1/projects/:id/documents', mountedAt('/v1/projects/:id/documents'), owner, documentRoutes(deps));
  app.use('/v1/projects/:id', mountedAt('/v1/projects/:id'), owner, ownerChatRoutes(deps));
  app.use('/v1/projects', mountedAt('/v1/projects'), owner, projectRoutes(deps));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
