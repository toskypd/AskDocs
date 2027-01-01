import { AppError, type Source, type StreamEvent } from '@askdocs/contracts';
import {
  AnswerStreamFilter,
  buildInstructions,
  buildQuestionPrompt,
  buildRewritePrompt,
  CHAT_SETTINGS,
  citedNumbers,
  cleanCitations,
  NOT_FOUND_MESSAGE,
  STALE_RESERVATION_MS,
  selectSources,
  smallTalk,
  smallTalkReply,
  sourceSnippet,
} from '@askdocs/core';
import { chatRepo, type Project, usageRepo } from '@askdocs/db';
import { generateText, type ModelMessage, Output, streamText } from 'ai';
import { z } from 'zod';
import type { AppDeps } from '../app.ts';
import type { Logger } from '../logger.ts';
import { retrieve } from './retrieve.ts';

export interface AskInput {
  project: Project;
  question: string;
  conversationId?: string | undefined;
  visitorId?: string | undefined;
  source: 'widget' | 'sdk' | 'admin';
  /** Client-supplied or generated; a retry with the same id is never charged twice. */
  requestId: string;
  signal: AbortSignal;
  log: Logger;
}

export type Emit = (event: StreamEvent) => void;

export interface ChatDeps extends Pick<AppDeps, 'db' | 'search' | 'ai' | 'env'> {
  metrics?: AppDeps['metrics'] | undefined;
  minRerankScore: number | undefined;
}

/**
 * Checks the limit before any paid work. Throws (as a normal JSON error, before streaming starts)
 * when the monthly limit is used up. Returns false for small talk, which is free.
 */
export async function reserveQuestion(
  deps: ChatDeps,
  input: Pick<AskInput, 'project' | 'question' | 'requestId'>,
): Promise<boolean> {
  if (smallTalk(input.question)) return false;
  const result = await usageRepo(deps.db, { staleReservationMs: STALE_RESERVATION_MS }).reserve(
    input.project.id,
    usageKey(input),
    input.project.monthlyQuestionLimit,
  );
  if (!result.ok && result.reason === 'duplicate')
    throw new AppError(
      'DUPLICATE_REQUEST',
      'This request was already sent. Ask again with a new request id.',
    );
  if (!result.ok)
    throw new AppError('QUOTA_EXCEEDED', 'This assistant has reached its monthly question limit.');
  return true;
}

const usageKey = (i: { project: Project; requestId: string }) => `${i.project.id}:${i.requestId}`;

/** The answer pipeline (steps 4-10). Emits start, delta*, sources, done; or error after start. */
export async function answerQuestion(
  deps: ChatDeps,
  input: AskInput,
  reserved: boolean,
  emit: Emit,
): Promise<void> {
  const chats = chatRepo(deps.db);
  const usage = usageRepo(deps.db, { staleReservationMs: STALE_RESERVATION_MS });
  const uKey = usageKey(input);
  const log = input.log;
  const metrics = deps.metrics;
  const startedAt = performance.now();
  const outcome = (name: string) => {
    metrics?.chatAnswers.inc({ outcome: name });
    metrics?.chatStepMs.observe(performance.now() - startedAt, { step: 'total' });
  };
  let charged = false;
  const charge = async () => {
    if (reserved && !charged) {
      charged = true;
      await usage.charge(uKey);
    }
  };

  let conversation: Awaited<ReturnType<typeof chats.findOrCreateConversation>>;
  let history: Awaited<ReturnType<typeof chats.history>>;
  let message: Awaited<ReturnType<typeof chats.createAssistantMessage>>;
  try {
    conversation = await chats.findOrCreateConversation(
      input.project.id,
      input.conversationId,
      input.visitorId,
      input.source,
    );
    history = await chats.history(conversation.id, CHAT_SETTINGS.historyMessages);
    await chats.addUserMessage(conversation.id, input.question);
    message = await chats.createAssistantMessage(conversation.id);
  } catch (err) {
    // Nothing was answered: give the question back and tell the client, instead of an empty stream.
    log.error({ err: (err as Error).message }, 'could not start the conversation');
    if (reserved) await usage.release(uKey).catch(() => undefined);
    outcome('failed');
    emit({
      type: 'error',
      code: 'INTERNAL',
      message: 'Something went wrong. Please try again.',
      requestId: input.requestId,
    });
    return;
  }
  emit({ type: 'start', conversationId: conversation.id, messageId: message.id });

  let visible = '';
  const send = async (text: string) => {
    if (!text) return;
    visible += text;
    await charge(); // Charged once the first word is sent.
    emit({ type: 'delta', text });
  };
  const finish = async (
    status: 'complete' | 'failed' | 'cancelled',
    answerable: boolean | null,
    sources: Source[],
    chunkIds: (string | null)[],
    scores: (number | null)[],
  ) => {
    await chats.finishAssistantMessage(message.id, {
      content: visible,
      status,
      answerable,
      sources: sources.map((s, i) => ({
        chunkId: chunkIds[i] ?? null,
        documentName: s.document,
        page: s.page,
        snippet: s.snippet,
        order: s.number,
        score: scores[i] ?? null,
      })),
    });
    if (!charged && reserved) await usage.release(uKey);
  };

  try {
    const talk = smallTalk(input.question);
    if (talk) {
      await send(smallTalkReply(talk, input.project.assistantName));
      await finish('complete', true, [], [], []);
      emit({ type: 'done', answerable: true });
      outcome('small_talk');
      return;
    }

    let t = performance.now();
    const searchQuery = history.length
      ? await rewriteFollowUp(deps, history, input.question, log)
      : input.question;
    if (history.length) metrics?.chatStepMs.observe(performance.now() - t, { step: 'rewrite' });
    const found = await retrieve({ ...deps, logger: log }, input.project.id, searchQuery, {
      signal: input.signal,
    });
    metrics?.chatStepMs.observe(found.timings.embedMs, { step: 'embed' });
    metrics?.chatStepMs.observe(found.timings.searchMs, { step: 'search' });
    metrics?.chatStepMs.observe(found.timings.rerankMs, { step: 'rerank' });
    if (!found.reranked && found.chunks.length) metrics?.errors.inc({ area: 'rerank', code: 'FALLBACK' });
    const best = found.chunks[0];
    const gate = found.reranked ? deps.minRerankScore : undefined;
    log.info(
      {
        ...roundTimings(found.timings),
        candidates: found.chunks.length,
        topScore: best?.score,
        reranked: found.reranked,
        rewritten: searchQuery !== input.question,
      },
      'retrieval',
    );

    if (!best || (gate !== undefined && best.score < gate)) {
      await send(NOT_FOUND_MESSAGE);
      await finish('complete', false, [], [], []);
      emit({ type: 'done', answerable: false });
      outcome('not_found');
      return;
    }

    const sources = selectSources(found.chunks);
    const messages: ModelMessage[] = [
      ...history.map((m) => ({ role: m.role, content: m.content }) as ModelMessage),
      { role: 'user', content: buildQuestionPrompt(input.question, sources) },
    ];
    const instructions = buildInstructions({
      assistantName: input.project.assistantName,
      productName: deps.env.PRODUCT_NAME,
      customInstructions: input.project.customInstructions,
    });

    const filter = new AnswerStreamFilter(sources.length);
    t = performance.now();
    const stream = await startWithFallback(deps, instructions, messages, input.signal, log);
    metrics?.chatStepMs.observe(performance.now() - t, { step: 'first_token' });
    let failed = false;
    try {
      for (;;) {
        const { value: part, done } = await stream.next();
        if (done) break;
        if (part.type === 'text-delta') await send(filter.push(part.text ?? ''));
        else if (part.type === 'error') throw part.error;
      }
      // AI SDK 7 ends the stream quietly when aborted, so check explicitly.
      if (input.signal.aborted) throw input.signal.reason ?? new Error('aborted');
      await send(filter.end());
    } catch (err) {
      if (input.signal.aborted) throw err;
      failed = true;
      log.error(
        { err: (err as Error).message, model: stream.modelId },
        'answer stream failed after it started',
      );
    }
    stream.recordUsage((inputTokens, outputTokens) =>
      usage.recordTokens(uKey, inputTokens, outputTokens, stream.modelId),
    );

    if (failed) {
      outcome('failed');
      metrics?.errors.inc({ area: 'llm', code: 'STREAM_FAILED' });
      await finish('failed', null, [], [], []);
      emit({
        type: 'error',
        code: 'AI_UNAVAILABLE',
        message: 'The answer was interrupted. Please try again.',
        requestId: input.requestId,
      });
      return;
    }
    if (filter.isNoAnswer) {
      await send(NOT_FOUND_MESSAGE);
      await finish('complete', false, [], [], []);
      emit({ type: 'done', answerable: false });
      outcome('not_found');
      return;
    }

    visible = cleanCitations(visible, sources.length);
    const cited = citedNumbers(visible)
      .map((n) => sources[n - 1])
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    const out: Source[] = cited.map((s) => ({
      number: s.number,
      document: s.documentName,
      page: s.page,
      snippet: sourceSnippet(s.text),
    }));
    emit({ type: 'sources', sources: out });
    await finish(
      'complete',
      true,
      out,
      cited.map((s) => s.chunkId),
      cited.map((s) => s.score),
    );
    // The text has already been streamed, so it stays; the client is told no source backs it.
    const uncited = out.length === 0;
    if (uncited) log.warn({ sourcesOffered: sources.length }, 'answer cited no source');
    emit({ type: 'done', answerable: true, ...(uncited && { uncited: true }) });
    outcome(uncited ? 'uncited' : 'answered');
  } catch (err) {
    if (input.signal.aborted) {
      outcome('cancelled');
      await finish('cancelled', null, [], [], []).catch(() => undefined);
      log.info('visitor closed the connection; answer cancelled');
      return;
    }
    await finish('failed', null, [], [], []).catch(() => undefined);
    const code = err instanceof AppError ? err.code : 'INTERNAL';
    outcome('failed');
    metrics?.errors.inc({ area: 'chat', code });
    const msg = err instanceof AppError ? err.message : 'Something went wrong while answering.';
    if (!(err instanceof AppError)) log.error({ err }, 'answer failed');
    emit({ type: 'error', code, message: msg, requestId: input.requestId });
  }
}

const roundTimings = (t: Record<string, number>) =>
  Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)]));

async function rewriteFollowUp(
  deps: ChatDeps,
  history: { role: 'user' | 'assistant'; content: string }[],
  question: string,
  log: Logger,
) {
  try {
    const { output } = await generateText({
      model: deps.ai.rewriteModel.model,
      output: Output.object({ schema: z.object({ standaloneQuestion: z.string().min(1).max(2000) }) }),
      prompt: buildRewritePrompt(history, question),
      temperature: 0,
      maxOutputTokens: 200,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(CHAT_SETTINGS.rewriteTimeoutMs),
    });
    return output.standaloneQuestion;
  } catch (err) {
    log.warn(
      { err: (err as Error).message },
      'follow-up rewrite failed; searching with the original question',
    );
    return question;
  }
}

type FullStreamPart = { type: string; text?: string; error?: unknown };

/**
 * Tries the main model, then up to two backups, but only until the first text arrives: once a word may
 * have reached the visitor, a failure becomes an error event instead of a silent switch.
 */
async function startWithFallback(
  deps: ChatDeps,
  instructions: string,
  messages: ModelMessage[],
  signal: AbortSignal,
  log: Logger,
) {
  let lastError: unknown;
  // The cap keeps a request within LONGEST_REQUEST_MS, which decides when a reservation counts as stale.
  for (const { id, model } of deps.ai.chatModels.slice(0, CHAT_SETTINGS.maxChatModels)) {
    if (signal.aborted) throw signal.reason;
    const result = streamText({
      model,
      instructions,
      messages,
      temperature: CHAT_SETTINGS.temperature,
      maxOutputTokens: CHAT_SETTINGS.maxAnswerTokens,
      maxRetries: 0,
      abortSignal: signal,
      timeout: { totalMs: CHAT_SETTINGS.llmTimeoutMs },
    });
    const iterator = (result.fullStream as AsyncIterable<FullStreamPart>)[Symbol.asyncIterator]();
    const buffered: FullStreamPart[] = [];
    try {
      for (;;) {
        const { value, done } = await iterator.next();
        if (done) break;
        if (value.type === 'error') throw value.error;
        buffered.push(value);
        if (value.type === 'text-delta') break;
      }
      return {
        modelId: id,
        async next(): Promise<IteratorResult<FullStreamPart>> {
          const head = buffered.shift();
          return head ? { value: head, done: false } : iterator.next();
        },
        recordUsage(save: (input: number, output: number) => Promise<void>) {
          Promise.resolve(result.totalUsage)
            .then((u) => save(u.inputTokens ?? 0, u.outputTokens ?? 0))
            .catch(() => undefined);
        },
      };
    } catch (err) {
      if (signal.aborted) throw err;
      lastError = err;
      log.warn(
        { model: id, err: (err as Error)?.message },
        'chat model failed before answering; trying the next one',
      );
    }
  }
  log.error({ err: (lastError as Error)?.message }, 'all chat models failed');
  throw new AppError('AI_UNAVAILABLE', 'The assistant is temporarily unavailable. Please try again.');
}
