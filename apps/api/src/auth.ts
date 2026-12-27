import { emailSignInEnabled, type ServerEnv } from '@docchat/contracts';
import type { Db } from '@docchat/db';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';

type AuthEnv = Pick<
  ServerEnv,
  | 'NODE_ENV'
  | 'APP_URL'
  | 'API_URL'
  | 'BETTER_AUTH_SECRET'
  | 'GOOGLE_CLIENT_ID'
  | 'GOOGLE_CLIENT_SECRET'
  | 'E2E_TEST_LOGIN'
>;

export function createAuth(env: AuthEnv, db: Db) {
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } }
      : {};
  return betterAuth({
    appName: 'docchat',
    // The admin panel proxies /api/auth to this server, so links and cookies use the panel's address.
    baseURL: env.APP_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.APP_URL],
    database: prismaAdapter(db, { provider: 'postgresql' }),
    // The test-only login needs a password account; it can never be on in production (checked at startup).
    emailAndPassword: { enabled: emailSignInEnabled(env) || env.E2E_TEST_LOGIN, minPasswordLength: 10 },
    socialProviders: google,
    telemetry: { enabled: false },
    advanced: { useSecureCookies: env.APP_URL.startsWith('https://') },
  });
}

export type Auth = ReturnType<typeof createAuth>;
