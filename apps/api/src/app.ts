import type { ServerEnv } from '@docchat/contracts';
import type { Db } from '@docchat/db';
import { toNodeHandler } from 'better-auth/node';
import express, { type Express } from 'express';
import type { Auth } from './auth.ts';
import type { Logger } from './logger.ts';
import { errorHandler, notFound } from './middleware/errors.ts';
import { requireOwner } from './middleware/owner.ts';
import { requestContext } from './middleware/request.ts';
import { healthRoutes } from './routes/health.ts';
import { projectRoutes } from './routes/projects.ts';
import { testLoginRoutes } from './routes/test-login.ts';

export interface AppDeps {
  env: ServerEnv;
  db: Db;
  auth: Auth;
  logger: Logger;
  /** Named readiness checks for /readyz. */
  readiness: Record<string, () => Promise<boolean>>;
  /** Removes everything a deleted project owned. Must be safe to run twice. */
  purgeProject(projectId: string): Promise<void>;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use(requestContext(deps.logger));

  app.use(healthRoutes(deps));

  // Better Auth reads the raw body itself, so it is mounted before the JSON parser.
  app.all('/api/auth/*splat', toNodeHandler(deps.auth));

  app.use(express.json({ limit: '100kb' }));

  if (deps.env.E2E_TEST_LOGIN && deps.env.NODE_ENV !== 'production') {
    app.use('/v1/test-login', testLoginRoutes(deps));
  }

  const owner = requireOwner(deps.auth);
  app.use('/v1/projects', owner, projectRoutes(deps));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
