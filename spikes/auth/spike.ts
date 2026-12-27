// Spike 6: Better Auth 1.7 + Prisma 7.10.1 (pg adapter) + Express 5.
import { PrismaPg } from '@prisma/adapter-pg';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import express from 'express';
import { PrismaClient } from './generated/prisma/client.ts';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
await prisma.session.deleteMany();
await prisma.account.deleteMany();
await prisma.user.deleteMany();

const auth = betterAuth({
  baseURL: 'http://localhost:4555',
  secret: 'spike-only-secret-not-used-anywhere-else-0123456789',
  database: prismaAdapter(prisma, { provider: 'postgresql' }),
  emailAndPassword: { enabled: true },
  socialProviders: { google: { clientId: 'spike-client-id', clientSecret: 'spike-client-secret' } },
});

const app = express();
app.all('/api/auth/*splat', toNodeHandler(auth)); // before express.json(), as Better Auth requires
app.use(express.json());
app.get('/me', async (req, res) => {
  const s = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!s) return res.status(401).json({ error: 'unauthenticated' });
  res.json({ email: s.user.email });
});

const server = app.listen(4555, async () => {
  const base = 'http://localhost:4555';
  const post = (path: string, body: unknown, cookie = '') =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, cookie }, body: JSON.stringify(body) });

  const up = await post('/api/auth/sign-up/email', { email: 'owner@example.com', password: 'correct-horse-battery', name: 'Owner' });
  console.log('sign-up status:', up.status);
  const bad = await post('/api/auth/sign-in/email', { email: 'owner@example.com', password: 'wrong-password-123' });
  console.log('sign-in wrong password status:', bad.status);
  const ok = await post('/api/auth/sign-in/email', { email: 'owner@example.com', password: 'correct-horse-battery' });
  const cookie = (ok.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  console.log('sign-in status:', ok.status, 'session cookie set:', cookie.includes('session_token'));
  const me = await fetch(base + '/me', { headers: { cookie } });
  console.log('/me with cookie:', me.status, await me.json());
  const anon = await fetch(base + '/me');
  console.log('/me without cookie:', anon.status);
  const g = await post('/api/auth/sign-in/social', { provider: 'google', callbackURL: '/' });
  const gj = (await g.json()) as { url?: string };
  console.log('google authorize url host:', gj.url ? new URL(gj.url).host : g.status);
  const rows = { users: await prisma.user.count(), sessions: await prisma.session.count(), accounts: await prisma.account.count() };
  console.log('db rows:', rows);
  const pass = up.status === 200 && bad.status === 401 && me.status === 200 && anon.status === 401 && gj.url?.includes('accounts.google.com');
  console.log(pass ? 'PASS' : 'FAIL');
  server.close();
  await prisma.$disconnect();
});
