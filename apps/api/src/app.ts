import type { AiClients } from '@docchat/ai';
import { type DocumentJobData, emailSignInEnabled, type ServerEnv } from '@docchat/contracts';
import type { Db } from '@docchat/db';
import type { SearchIndex } from '@docchat/search';
import type { FileStorage } from '@docchat/storage';
import { toNodeHandler } from 'better-auth/node';
import type { Queue } from 'bullmq';
import express, { type Express } from 'express';
import type { Redis } from 'ioredis';
import type { Auth } from './auth.ts';
import type { Logger } from './logger.ts';
import { errorHandler, notFound } from './middleware/errors.ts';
import { requireOwner } from './middleware/owner.ts';
import { requestContext } from './middleware/request.ts';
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

  // Chat routes accept requests from allowed websites (CORS), so they get their own preflight handling.
  app.use('/v1', express.json({ limit: '32kb' }), chatRoutes(deps));
  app.use(express.json({ limit: '100kb' }));

  // Lets the sign-in page show only the methods that are turned on.
  app.get('/v1/auth-methods', (_req, res) => {
    res.json({
      google: Boolean(deps.env.GOOGLE_CLIENT_ID),
      email: emailSignInEnabled(deps.env),
      testLogin: deps.env.E2E_TEST_LOGIN && deps.env.NODE_ENV !== 'production',
      productName: deps.env.PRODUCT_NAME,
    });
  });

  if (deps.env.E2E_TEST_LOGIN && deps.env.NODE_ENV !== 'production') {
    app.use('/v1/test-login', testLoginRoutes(deps));
  }

  const owner = requireOwner(deps.auth);
  app.use('/v1/projects/:id/documents', owner, documentRoutes(deps));
  app.use('/v1/projects/:id', owner, ownerChatRoutes(deps));
  app.use('/v1/projects', owner, projectRoutes(deps));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
