import { Router } from 'express';
import type { AppDeps } from '../app.ts';

export function healthRoutes(deps: AppDeps): Router {
  const r = Router();
  r.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });
  r.get('/readyz', async (_req, res) => {
    const entries = await Promise.all(
      Object.entries(deps.readiness).map(async ([name, check]) => {
        try {
          return [name, await Promise.race([check(), timeout(3000)])] as const;
        } catch {
          return [name, false] as const;
        }
      }),
    );
    const checks = Object.fromEntries(entries);
    const ok = entries.every(([, v]) => v);
    res.status(ok ? 200 : 503).json({ ok, checks });
  });
  return r;
}

const timeout = (ms: number) =>
  new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms).unref());
