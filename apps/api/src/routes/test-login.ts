import { createHmac } from 'node:crypto';
import { AppError } from '@askdocs/contracts';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app.ts';

/**
 * Test-only sign-in for Playwright. Mounted only when E2E_TEST_LOGIN=true, which startup refuses in
 * production. Signs the email in (creating the user if needed) and passes the session cookie through.
 */
export function testLoginRoutes(deps: AppDeps): Router {
  const r = Router();
  r.post('/', async (req, res) => {
    const { email } = z.object({ email: z.email() }).parse(req.body);
    const password = createHmac('sha256', deps.env.BETTER_AUTH_SECRET).update(`e2e:${email}`).digest('hex');
    const name = email.split('@')[0] ?? 'Tester';
    const signIn = () => deps.auth.api.signInEmail({ body: { email, password }, asResponse: true });
    let response = await signIn();
    if (!response.ok) {
      await deps.auth.api.signUpEmail({ body: { email, password, name }, asResponse: true });
      response = await signIn();
    }
    if (!response.ok) throw new AppError('UNAUTHENTICATED', 'Test login failed.');
    for (const cookie of response.headers.getSetCookie()) res.append('set-cookie', cookie);
    res.json({ ok: true });
  });
  return r;
}
