import { parseServerEnv, type ServerEnv } from '@docchat/contracts';
import { createDb, projectRepo } from '@docchat/db';
import type { AppDeps } from './app.ts';
import { createAuth } from './auth.ts';
import { createLogger } from './logger.ts';

/** Builds real dependencies from the environment. Throws (and the process exits) if config is invalid. */
export function createDeps(env: ServerEnv = parseServerEnv()): AppDeps & { close(): Promise<void> } {
  const logger = createLogger(env.LOG_LEVEL);
  const db = createDb(env.DATABASE_URL);
  const auth = createAuth(env, db);
  return {
    env,
    db,
    auth,
    logger,
    readiness: {
      postgres: async () => (await db.$queryRaw<{ ok: number }[]>`select 1 as ok`).length === 1,
    },
    async purgeProject(projectId) {
      await projectRepo(db).purge(projectId);
    },
    async close() {
      await db.$disconnect();
    },
  };
}
