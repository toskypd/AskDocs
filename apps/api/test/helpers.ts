import type { AddressInfo } from 'node:net';
import { startInfra, TestClient } from '@docchat/testkit';
import { createApp } from '../src/app.ts';
import { createDeps } from '../src/deps.ts';

/** Starts containers plus the API on a random port. */
export async function startApi(
  services: Parameters<typeof startInfra>[0] = {},
  overrides: Record<string, string> = {},
) {
  const infra = await startInfra(services, overrides);
  const deps = createDeps(infra.env);
  await deps.search.ensureCollection();
  const app = createApp(deps);
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    deps,
    baseUrl,
    client: () => new TestClient(baseUrl, infra.env.APP_URL),
    async stop() {
      await new Promise((r) => server.close(r));
      await deps.close();
      await infra.stop();
    },
  };
}
