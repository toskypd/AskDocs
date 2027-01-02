import { z } from 'zod';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

const csv = optionalString.transform((v) =>
  v
    ? v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [],
);

const bool = z
  .enum(['true', 'false', ''])
  .optional()
  .transform((v) => v === 'true');

const optionalNumber = optionalString.transform((v, ctx) => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: 'custom', message: 'must be a number' });
    return z.NEVER;
  }
  return n;
});

export const serverEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PRODUCT_NAME: z.string().min(1).default('AskDocs'),
    APP_URL: z.url(),
    API_URL: z.url(),
    PORT: z.coerce.number().int().positive().default(4000),

    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    QDRANT_URL: z.url(),
    QDRANT_API_KEY: optionalString,

    DOCS_AI_URL: z.url(),
    DOCS_AI_TOKEN: z.string().min(16, 'must be at least 16 characters'),

    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_DIR: z.string().min(1).default('./.data/files'),
    S3_BUCKET: optionalString,
    S3_REGION: optionalString,
    S3_ENDPOINT: optionalString,

    BETTER_AUTH_SECRET: z.string().min(32, 'must be at least 32 characters'),
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    /**
     * Who may sign in to the admin panel: emails and/or whole domains ("@example.com"), comma separated.
     * Required in production; without it any Google account could sign up and spend the paid models.
     */
    ALLOWED_EMAILS: csv.transform((list) => list.map((e) => e.toLowerCase())),

    AI_PROVIDER: z.enum(['fake', 'live']).default('fake'),
    OPENAI_API_KEY: optionalString,
    OPENROUTER_API_KEY: optionalString,
    CHAT_MODEL: optionalString,
    CHAT_FALLBACK_MODELS: csv,
    REWRITE_MODEL: optionalString,
    JUDGE_MODEL: optionalString,
    EMBEDDING_MODEL: z.string().min(1).default('text-embedding-3-small'),
    EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1536),
    RERANK_MODEL: z.string().min(1).default('Xenova/ms-marco-MiniLM-L-6-v2'),
    MIN_RERANK_SCORE: optionalNumber,

    // Per-owner limits, so one account cannot fill the disk, the parse queue or the AI budget.
    MAX_PROJECTS_PER_OWNER: z.coerce.number().int().positive().default(50),
    MAX_DOCUMENTS_PER_PROJECT: z.coerce.number().int().positive().default(1000),
    MAX_PROJECT_STORAGE_MB: z.coerce.number().int().positive().default(2048),
    UPLOADS_PER_OWNER_PER_HOUR: z.coerce.number().int().positive().default(200),
    ADMIN_QUESTIONS_PER_OWNER_PER_MINUTE: z.coerce.number().int().positive().default(30),

    /** When set, GET /metrics is served to requests with `Authorization: Bearer <token>`. */
    METRICS_TOKEN: optionalString,
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    E2E_TEST_LOGIN: bool,
  })
  .superRefine((env, ctx) => {
    const require = (key: keyof typeof env, why: string) => {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `is required ${why}` });
    };
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['GOOGLE_CLIENT_ID'],
        message: 'set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
      });
    }
    // Google sign-in means real accounts from anywhere, so a list is needed in any environment, not only production.
    if (env.GOOGLE_CLIENT_ID && env.NODE_ENV !== 'production' && env.ALLOWED_EMAILS.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOWED_EMAILS'],
        message: 'is required when Google sign-in is set up: list the emails or @domains that may sign in',
      });
    }
    if (env.AI_PROVIDER === 'live') {
      require('OPENROUTER_API_KEY', 'when AI_PROVIDER=live');
      require('CHAT_MODEL', 'when AI_PROVIDER=live');
      require('REWRITE_MODEL', 'when AI_PROVIDER=live');
    }
    if (env.STORAGE_DRIVER === 's3') {
      require('S3_BUCKET', 'when STORAGE_DRIVER=s3');
      require('S3_REGION', 'when STORAGE_DRIVER=s3');
    }
    if (env.NODE_ENV === 'production') {
      if (env.AI_PROVIDER === 'fake') {
        ctx.addIssue({
          code: 'custom',
          path: ['AI_PROVIDER'],
          message: 'fake AI is not allowed in production',
        });
      }
      if (env.E2E_TEST_LOGIN) {
        ctx.addIssue({
          code: 'custom',
          path: ['E2E_TEST_LOGIN'],
          message: 'test login is not allowed in production',
        });
      }
      require('GOOGLE_CLIENT_ID', 'in production (email sign-in is for local use only)');
      if (env.ALLOWED_EMAILS.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['ALLOWED_EMAILS'],
          message: 'is required in production: list the emails or @domains that may sign in',
        });
      }
    }
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class EnvError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'EnvError';
    this.issues = issues;
  }
}

/** Parse the environment. Throws EnvError listing every problem; never falls back to a made-up secret. */
export function parseServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    throw new EnvError(result.error.issues.map((i) => `${i.path.join('.') || '(env)'} ${i.message}`));
  }
  return result.data;
}

/** True when `email` is listed, or its whole domain is ("@example.com"). An empty list allows everyone. */
export function emailAllowed(email: string, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  const e = email.trim().toLowerCase();
  return allowed.some((a) => (a.startsWith('@') ? e.endsWith(a) : e === a));
}

/** Email and password sign-in exists only for local use without Google keys. */
export function emailSignInEnabled(env: Pick<ServerEnv, 'NODE_ENV' | 'GOOGLE_CLIENT_ID'>): boolean {
  return env.NODE_ENV !== 'production' && !env.GOOGLE_CLIENT_ID;
}

/**
 * The local demo account (created by `pnpm db:seed` and by docker-compose.try.yml). Its password is public, so
 * the sign-in page offers it only on an offline, non-production server where the account exists.
 */
export const DEMO_LOGIN = { email: 'demo@example.com', password: 'demo-password' } as const;
