import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider';
import { MockLanguageModelV4 } from 'ai/test';

export interface FakeLlmOptions {
  /** Pause between streamed words, so tests can cancel mid-answer. */
  delayMs?: number;
}

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
});

function promptText(options: LanguageModelV4CallOptions): string {
  return options.prompt
    .map((m) =>
      typeof m.content === 'string'
        ? m.content
        : m.content
            .map((part) => ('text' in part && typeof part.text === 'string' ? part.text : ''))
            .join(''),
    )
    .join('\n');
}

function lastUserText(options: LanguageModelV4CallOptions): string {
  const user = [...options.prompt].reverse().find((m) => m.role === 'user');
  if (!user || typeof user.content === 'string') return (user?.content as string | undefined) ?? '';
  return user.content.map((p) => ('text' in p && typeof p.text === 'string' ? p.text : '')).join('');
}

/**
 * Answer text the fake gives: the start of source 1's content with a citation, or NO_ANSWER without sources.
 * Only the `Content:` part is used, so the source name and section path never appear in an answer.
 */
export function fakeAnswer(prompt: string): string {
  const first = /<source number="1"[^>]*>([\s\S]*?)<\/source>/.exec(prompt)?.[1] ?? '';
  const content = /^Content: ([\s\S]*)$/m.exec(first)?.[1] ?? first;
  if (!content.trim()) return 'NO_ANSWER';
  // Table rows read "Team · $39;" (as in source previews), not raw Markdown pipes and divider rows.
  const text = content
    .trim()
    .split('\n')
    .filter((line) => !(line.includes('|') && /^\|?[\s:|-]*-[\s:|-]*\|?$/.test(line.trim())))
    .map((line) =>
      line.trim().startsWith('|')
        ? `${line
            .trim()
            .replace(/^\|\s*|\s*\|$/g, '')
            .split(/\s*\|\s*/)
            .join(' · ')};`
        : line,
    )
    .join(' ')
    .replace(/\s+/g, ' ');
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  let answer = '';
  for (const s of sentences) {
    if (answer && answer.length + s.length > 300) break;
    answer += s;
  }
  return `${answer.trim()} [1]`;
}

/** Fake chat model: streams `fakeAnswer` word by word and honours cancellation. */
export function createFakeChatModel(options: FakeLlmOptions = {}) {
  const delayMs = options.delayMs ?? 0;
  return new MockLanguageModelV4({
    provider: 'fake',
    modelId: 'fake-chat',
    doStream: async (call) => {
      const words = fakeAnswer(promptText(call)).split(/(?<= )/);
      const inputTokens = Math.ceil(promptText(call).length / 4);
      let i = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        start(c) {
          c.enqueue({ type: 'stream-start', warnings: [] });
          c.enqueue({ type: 'text-start', id: 't' });
        },
        pull(c) {
          return new Promise<void>((resolve) => {
            const step = () => {
              if (call.abortSignal?.aborted) {
                c.error(call.abortSignal.reason ?? new DOMException('Aborted', 'AbortError'));
                return resolve();
              }
              const word = words[i++];
              if (word === undefined) {
                c.enqueue({ type: 'text-end', id: 't' });
                c.enqueue({
                  type: 'finish',
                  finishReason: { unified: 'stop', raw: undefined },
                  usage: usage(inputTokens, words.length),
                });
                c.close();
              } else {
                c.enqueue({ type: 'text-delta', id: 't', delta: word });
              }
              resolve();
            };
            if (delayMs > 0) timer = setTimeout(step, delayMs);
            else step();
          });
        },
        cancel() {
          clearTimeout(timer);
        },
      });
      return { stream };
    },
  });
}

/**
 * Fake follow-up rewriter: joins the previous visitor question with the new one.
 * Crude, but it gives offline search the subject a short follow-up leaves out.
 */
export function createFakeRewriteModel() {
  return new MockLanguageModelV4({
    provider: 'fake',
    modelId: 'fake-rewrite',
    doGenerate: async (call) => {
      const text = lastUserText(call);
      const question = /<question>([\s\S]*?)<\/question>/.exec(text)?.[1]?.trim() ?? text.trim();
      const history = /<history>([\s\S]*?)<\/history>/.exec(text)?.[1] ?? '';
      const previous = [...history.matchAll(/<visitor>([\s\S]*?)<\/visitor>/g)].pop()?.[1]?.trim();
      const standaloneQuestion = previous ? `${question} (${previous})` : question;
      return {
        content: [{ type: 'text', text: JSON.stringify({ standaloneQuestion }) }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: usage(Math.ceil(text.length / 4), 20),
        warnings: [],
      };
    },
  });
}
