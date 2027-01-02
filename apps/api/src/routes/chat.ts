import {
  AppError,
  chatRequestSchema,
  conversationsQuerySchema,
  feedbackSchema,
  type Source,
  type StreamEvent,
} from '@askdocs/contracts';
import { STALE_RESERVATION_MS } from '@askdocs/core';
import { chatRepo, type Project, usageRepo } from '@askdocs/db';
import { type Request, type Response, Router } from 'express';
import type { AppDeps } from '../app.ts';
import { answerQuestion, type ChatDeps, reserveQuestion } from '../chat/service.ts';
import { chatPreflight, keyOf, requireApiKey } from '../middleware/api-key.ts';
import { chatRateLimit, ownerRateLimit } from '../middleware/rate-limit.ts';
import { logOf } from '../middleware/request.ts';
import { loadOwnedProject } from './projects.ts';

const KEEPALIVE_MS = 15_000;

function chatDeps(deps: AppDeps): ChatDeps {
  return { ...deps, minRerankScore: deps.env.MIN_RERANK_SCORE ?? deps.ai.defaultMinRerankScore };
}

/** Runs one question and writes it as SSE (default) or as one JSON body when stream=false. */
async function handleAsk(
  deps: AppDeps,
  req: Request,
  res: Response,
  project: Project,
  source: 'widget' | 'sdk' | 'admin',
) {
  const body = chatRequestSchema.parse(req.body);
  const requestId = String(res.locals.requestId);
  const log = logOf(res.locals).child({ projectId: project.id });
  const cd = chatDeps(deps);
  // Limit check happens before the response starts, so a full quota is a normal 429 JSON error.
  const reserved = await reserveQuestion(cd, { project, question: body.question, requestId });

  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) ac.abort(new Error('client disconnected'));
  });
  const input = {
    project,
    question: body.question,
    conversationId: body.conversationId,
    visitorId: body.visitorId,
    source,
    requestId,
    signal: ac.signal,
    log,
  };

  if (!body.stream) {
    const collected: {
      text: string;
      sources: Source[];
      done?: StreamEvent;
      start?: StreamEvent;
      error?: StreamEvent;
    } = { text: '', sources: [] };
    await answerQuestion(cd, input, reserved, (e) => {
      if (e.type === 'delta') collected.text += e.text;
      else if (e.type === 'sources') collected.sources = e.sources;
      else collected[e.type] = e;
    });
    const err = collected.error;
    if (err?.type === 'error') {
      res
        .status(err.code === 'AI_UNAVAILABLE' ? 503 : 500)
        .json({ error: { code: err.code, message: err.message, requestId } });
      return;
    }
    const start = collected.start as Extract<StreamEvent, { type: 'start' }>;
    const done = collected.done as Extract<StreamEvent, { type: 'done' }> | undefined;
    res.json({
      conversationId: start.conversationId,
      messageId: start.messageId,
      answer: collected.text,
      sources: collected.sources,
      answerable: done?.answerable ?? false,
      ...(done?.uncited && { uncited: true }),
    });
    return;
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.flushHeaders();
  const keepalive = setInterval(() => res.write(': keep-alive\n\n'), KEEPALIVE_MS);
  try {
    await answerQuestion(cd, input, reserved, (e) => {
      if (res.writableEnded) return;
      const { type, ...data } = e;
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    });
  } finally {
    clearInterval(keepalive);
    res.end();
  }
}

/** Visitor and developer routes, authenticated by API key. */
export function chatRoutes(deps: AppDeps): Router {
  const r = Router();
  const auth = requireApiKey(deps);
  const limit = chatRateLimit(deps.redis, deps.logger);
  r.use(chatPreflight);

  r.get('/widget/config', auth, (_req, res) => {
    const { project } = keyOf(res.locals);
    res.json({
      productName: deps.env.PRODUCT_NAME,
      assistantName: project.assistantName,
      welcomeMessage: project.welcomeMessage,
      suggestedQuestions: project.suggestedQuestions,
      ...(deps.ai.provider === 'fake' && { offline: true }),
    });
  });

  r.post('/chat', auth, limit, async (req, res) => {
    const key = keyOf(res.locals);
    await handleAsk(deps, req, res, key.project, key.kind === 'publishable' ? 'widget' : 'sdk');
  });

  r.post('/messages/:id/feedback', auth, limit, async (req, res) => {
    const { project } = keyOf(res.locals);
    const { rating, comment } = feedbackSchema.parse(req.body);
    const chats = chatRepo(deps.db);
    const messageId = String(req.params.id);
    if (!(await chats.messageInProject(project.id, messageId)))
      throw new AppError('NOT_FOUND', 'Message not found.');
    await chats.saveFeedback(messageId, rating, comment);
    res.status(204).end();
  });
  return r;
}

/** Owner routes: test chat in the admin panel, chat history, usage. */
export function ownerChatRoutes(deps: AppDeps): Router {
  const r = Router({ mergeParams: true });
  const projectId = (req: Request) => (req.params as { id?: string }).id ?? '';

  const ownerLimit = ownerRateLimit(
    deps.redis,
    deps.logger,
    { name: 'admin-chat', limit: deps.env.ADMIN_QUESTIONS_PER_OWNER_PER_MINUTE, windowSeconds: 60 },
    'Too many questions.',
  );

  r.post('/chat', ownerLimit, async (req, res) => {
    const project = await loadOwnedProject(deps, res.locals, projectId(req));
    await handleAsk(deps, req, res, project, 'admin');
  });

  r.post('/messages/:messageId/feedback', async (req, res) => {
    const project = await loadOwnedProject(deps, res.locals, projectId(req));
    const { rating, comment } = feedbackSchema.parse(req.body);
    const chats = chatRepo(deps.db);
    if (!(await chats.messageInProject(project.id, req.params.messageId)))
      throw new AppError('NOT_FOUND', 'Message not found.');
    await chats.saveFeedback(req.params.messageId, rating, comment);
    res.status(204).end();
  });

  r.get('/conversations', async (req, res) => {
    const project = await loadOwnedProject(deps, res.locals, projectId(req));
    const q = conversationsQuerySchema.parse(req.query);
    const rows = await chatRepo(deps.db).listConversations(project.id, {
      unanswered: q.unanswered === 'true',
      cursor: q.cursor,
      limit: q.limit,
    });
    const page = rows.slice(0, q.limit);
    res.json({
      conversations: page.map((c) => ({
        id: c.id,
        source: c.source,
        visitorId: c.visitorId,
        createdAt: c.createdAt,
        lastMessageAt: c.lastMessageAt,
        messages: c.messages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          status: m.status,
          answerable: m.answerable,
          createdAt: m.createdAt,
          feedback: m.feedback ? { rating: m.feedback.rating, comment: m.feedback.comment } : null,
          sources: m.sources.map((s) => ({
            number: s.order,
            document: s.documentName,
            page: s.page,
            snippet: s.snippet,
          })),
        })),
      })),
      nextCursor: rows.length > q.limit ? page[page.length - 1]?.id : null,
    });
  });

  r.get('/usage', async (req, res) => {
    const project = await loadOwnedProject(deps, res.locals, projectId(req));
    const summary = await usageRepo(deps.db, { staleReservationMs: STALE_RESERVATION_MS }).monthSummary(
      project.id,
    );
    res.json({ usage: { ...summary, monthlyQuestionLimit: project.monthlyQuestionLimit } });
  });
  return r;
}
