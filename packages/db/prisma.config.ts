import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Commands run from this folder, so load the repository's .env when DATABASE_URL is not already set.
const rootEnv = new URL('../../.env', import.meta.url);
if (!process.env.DATABASE_URL && existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` needs no database, so a placeholder is fine there; migrate commands need the real URL.
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://placeholder@localhost:5432/placeholder' },
});
