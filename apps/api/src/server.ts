import { warnIfFakeAi } from '@askdocs/ai';
import { EnvError } from '@askdocs/contracts';
import { createApp } from './app.ts';
import { createDeps } from './deps.ts';

let deps: ReturnType<typeof createDeps>;
try {
  deps = createDeps();
} catch (err) {
  if (err instanceof EnvError) {
    console.error(err.message);
    process.exit(1);
  }
  throw err;
}

const app = createApp(deps);
const server = app.listen(deps.env.PORT, () => {
  deps.logger.info({ port: deps.env.PORT, aiProvider: deps.env.AI_PROVIDER }, 'api listening');
  warnIfFakeAi(deps.ai, deps.logger);
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  deps.logger.info({ signal }, 'shutting down');
  const force = setTimeout(() => process.exit(1), 15_000).unref();
  server.close(async () => {
    await deps.close();
    clearTimeout(force);
    process.exit(0);
  });
  server.closeIdleConnections();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
