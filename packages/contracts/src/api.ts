import { z } from 'zod';

const origin = z
  .url()
  .refine((u) => {
    const p = new URL(u);
    return (p.protocol === 'https:' || p.protocol === 'http:') && p.pathname === '/' && !p.search && !p.hash;
  }, 'must be an origin like https://example.com')
  .transform((u) => new URL(u).origin);

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    assistantName: z.string().trim().min(1).max(60),
    welcomeMessage: z.string().trim().max(500),
    customInstructions: z.string().trim().max(2000),
    suggestedQuestions: z.array(z.string().trim().min(1).max(200)).max(6),
    allowedOrigins: z.array(origin).max(20),
    monthlyQuestionLimit: z.number().int().min(0).max(1_000_000),
  })
  .partial()
  .strict();

export const createKeySchema = z.object({ kind: z.enum(['publishable', 'secret']) });

export const MAX_QUESTION_CHARS = 2000;

export const chatRequestSchema = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_CHARS),
  conversationId: z.string().min(1).max(64).optional(),
  visitorId: z.string().min(1).max(128).optional(),
  stream: z.boolean().default(true),
});

export const feedbackSchema = z.object({
  rating: z.enum(['up', 'down']),
  comment: z.string().trim().max(1000).optional(),
});

export const conversationsQuerySchema = z.object({
  unanswered: z.enum(['true', 'false']).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const documentStatuses = [
  'queued',
  'parsing',
  'chunking',
  'embedding',
  'indexing',
  'ready',
  'failed',
] as const;
export type DocumentStatus = (typeof documentStatuses)[number];

export interface Source {
  number: number;
  document: string;
  page: number | null;
  snippet: string;
}

export type StreamEvent =
  | { type: 'start'; conversationId: string; messageId: string }
  | { type: 'delta'; text: string }
  | { type: 'sources'; sources: Source[] }
  /** `uncited` is set (true) only when the model answered without citing any source. */
  | { type: 'done'; answerable: boolean; uncited?: true }
  | { type: 'error'; code: string; message: string; requestId: string };

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type ChatRequest = z.infer<typeof chatRequestSchema>;
