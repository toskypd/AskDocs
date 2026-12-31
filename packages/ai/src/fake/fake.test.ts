import { generateText, Output, streamText } from 'ai';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { embedTexts } from '../embed.ts';
import { createAiClients, FAKE_AI_WARNING, openRouterEmbeddingId, warnIfFakeAi } from '../index.ts';
import { fakeEmbed } from './embedding.ts';
import { createFakeChatModel, createFakeRewriteModel, fakeAnswer } from './llm.ts';
import { fakeRerankScore } from './rerank.ts';

const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

describe('fake embeddings', () => {
  it('are deterministic, normalised and the configured size', () => {
    const a = fakeEmbed('Refunds on the Pro plan', 1536);
    expect(a).toEqual(fakeEmbed('Refunds on the Pro plan', 1536));
    expect(a).toHaveLength(1536);
    expect(Math.hypot(...a)).toBeCloseTo(1, 6);
  });

  it('put related text closer than unrelated text', () => {
    const q = fakeEmbed('How do refunds work for the Pro plan?', 1536);
    const related = fakeEmbed('Pro plan refunds are available within 30 days.', 1536);
    const unrelated = fakeEmbed('Our office opens at 9am on weekdays.', 1536);
    expect(cosine(q, related)).toBeGreaterThan(cosine(q, unrelated));
  });

  it('work through embedMany like a real model', async () => {
    const ai = createAiClients(fakeEnv);
    const { embeddings } = await embedTexts(ai, ['one', 'two']);
    expect(embeddings).toHaveLength(2);
    expect(embeddings[0]).toHaveLength(1536);
  });
});

describe('fake reranker', () => {
  it('scores by shared words, including exact codes', () => {
    expect(fakeRerankScore('What does ERR-4012 mean?', 'Error ERR-4012: file too large')).toBeGreaterThan(
      fakeRerankScore('What does ERR-4012 mean?', 'Error ERR-5000: server busy'),
    );
    expect(fakeRerankScore('refund policy', 'nothing related here')).toBe(0);
  });
});

describe('fake chat model', () => {
  it('answers from source 1 with a citation', async () => {
    const result = streamText({
      model: createFakeChatModel(),
      prompt: '<source number="1" document="a.pdf">Refunds take 30 days. Contact billing.</source>',
    });
    expect(await result.text).toBe('Refunds take 30 days. Contact billing. [1]');
  });

  it('reads a Markdown table as plain text, not pipes and divider rows', () => {
    const prompt = [
      '<source number="1" document="p.pdf">',
      '[1]',
      'Source: p.pdf',
      'Content: | Plan | Price |',
      '|------|-------|',
      '| Team | $39 |',
      '</source>',
    ].join('\n');
    const answer = fakeAnswer(prompt);
    expect(answer).toBe('Plan · Price; Team · $39; [1]');
    expect(answer).not.toContain('|');
  });

  it('answers from the content only, never the source name or section path', () => {
    const prompt = [
      '<source number="1" document="site.md">',
      '[1]',
      'Source: site.md',
      'Section: Company website > About us',
      'Content: The company was founded in 2019. It has two founders.',
      '</source>',
    ].join('\n');
    const answer = fakeAnswer(prompt);
    expect(answer).toBe('The company was founded in 2019. It has two founders. [1]');
    expect(answer).not.toMatch(/About us|Source:|Section:|site\.md/);
  });

  it('warns loudly whenever the fake models are in use', () => {
    const logger = { warn: vi.fn() };
    warnIfFakeAi({ provider: 'fake' }, logger);
    expect(logger.warn).toHaveBeenCalledWith(FAKE_AI_WARNING);
    expect(FAKE_AI_WARNING).toMatch(/not written by an LLM.*AI_PROVIDER=live/);
    logger.warn.mockClear();
    warnIfFakeAi({ provider: 'live' }, logger);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('returns NO_ANSWER without sources', () => {
    expect(fakeAnswer('no sources here')).toBe('NO_ANSWER');
  });

  it('stops streaming when aborted', async () => {
    const ac = new AbortController();
    const result = streamText({
      model: createFakeChatModel({ delayMs: 20 }),
      prompt: `<source number="1" document="a">${'word '.repeat(50)}.</source>`,
      abortSignal: ac.signal,
    });
    let deltas = 0;
    // AI SDK 7 ends the text stream quietly on abort (no throw); what matters is that it stops early.
    try {
      for await (const _ of result.textStream) {
        if (++deltas === 3) ac.abort();
      }
    } catch {
      // Older behaviour threw an AbortError; either way the stream must stop.
    }
    expect(deltas).toBeGreaterThanOrEqual(3);
    expect(deltas).toBeLessThan(6);
  });
});

describe('fake rewrite model', () => {
  it('adds the previous visitor question to a follow-up', async () => {
    const { output } = await generateText({
      model: createFakeRewriteModel(),
      output: Output.object({ schema: z.object({ standaloneQuestion: z.string() }) }),
      prompt:
        '<history><visitor>What is the Pro plan?</visitor></history><question>How much is it?</question>',
    });
    expect(output.standaloneQuestion).toBe('How much is it? (What is the Pro plan?)');
  });
});

describe('createAiClients', () => {
  it('embeds through OpenRouter unless an OpenAI key is set', () => {
    const live = {
      ...fakeEnv,
      AI_PROVIDER: 'live' as const,
      OPENROUTER_API_KEY: 'k',
      CHAT_MODEL: 'a/b',
      REWRITE_MODEL: 'a/b',
    };
    const viaRouter = createAiClients(live).embedding.model as { provider: string; modelId: string };
    expect(viaRouter.provider).toMatch(/openrouter/);
    expect(viaRouter.modelId).toBe('openai/text-embedding-3-small');
    const direct = createAiClients({ ...live, OPENAI_API_KEY: 'k' }).embedding.model as { provider: string };
    expect(direct.provider).toMatch(/openai/);
    expect(createAiClients(live).embedding.modelId).toBe('text-embedding-3-small');
    expect(
      createAiClients({ ...live, RERANK_MODEL: 'Xenova/ms-marco-MiniLM-L-6-v2' }).defaultMinRerankScore,
    ).toBe(-7);
    expect(createAiClients({ ...live, RERANK_MODEL: 'other' }).defaultMinRerankScore).toBeUndefined();
  });

  it('adds the openai/ prefix only to bare model names', () => {
    expect(openRouterEmbeddingId('text-embedding-3-small')).toBe('openai/text-embedding-3-small');
    expect(openRouterEmbeddingId('qwen/qwen3-embedding-8b')).toBe('qwen/qwen3-embedding-8b');
  });

  it('refuses fakes in production', () => {
    expect(() => createAiClients({ ...fakeEnv, NODE_ENV: 'production' })).toThrow(
      /not allowed in production/,
    );
  });
});

const fakeEnv = {
  NODE_ENV: 'test' as const,
  AI_PROVIDER: 'fake' as const,
  OPENAI_API_KEY: undefined,
  OPENROUTER_API_KEY: undefined,
  CHAT_MODEL: undefined,
  CHAT_FALLBACK_MODELS: [],
  REWRITE_MODEL: undefined,
  EMBEDDING_MODEL: 'text-embedding-3-small',
  EMBEDDING_DIMENSIONS: 1536,
  RERANK_MODEL: 'x',
  DOCS_AI_URL: 'http://localhost:8000',
  DOCS_AI_TOKEN: 'x'.repeat(32),
};
