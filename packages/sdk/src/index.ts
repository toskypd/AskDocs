import { readSse } from './sse.ts';

export { readSse, type SseMessage, SseParser } from './sse.ts';

export interface Source {
  number: number;
  document: string;
  page: number | null;
  snippet: string;
}

export type ChatEvent =
  | { type: 'start'; conversationId: string; messageId: string }
  | { type: 'delta'; text: string }
  | { type: 'sources'; sources: Source[] }
  /** `uncited` is true only when the answer cites no source. */
  | { type: 'done'; answerable: boolean; uncited?: true };

export interface Answer {
  conversationId: string;
  messageId: string;
  answer: string;
  sources: Source[];
  answerable: boolean;
  /** True when the answer cites no source; it may not come from your documents. */
  uncited?: true;
}

export interface AskOptions {
  /** Continue an earlier conversation so follow-up questions work. */
  conversationId?: string;
  /** Your own id for the person asking (optional). */
  visitorId?: string;
  signal?: AbortSignal;
}

export interface WidgetConfig {
  productName: string;
  assistantName: string;
  welcomeMessage: string;
  suggestedQuestions: string[];
  /** The server runs without AI models: answers quote the documents instead of being written. */
  offline?: true;
}

export interface AskDocsOptions {
  /** A secret key (sk_) on servers, or a publishable key (pk_) in browsers on an allowed website. */
  apiKey: string;
  /** API base URL, for example https://chat.example.com. */
  baseUrl?: string;
  /** Retries for network errors and 429/5xx answers, only before a response starts. Default 2. */
  maxRetries?: number;
  fetch?: typeof fetch;
}

/** Error from the API, or a network failure (`code: 'NETWORK_ERROR'`). */
export class AskDocsError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId: string | undefined;
  constructor(code: string, message: string, status: number, requestId?: string) {
    super(message);
    this.name = 'AskDocsError';
    this.code = code;
    this.status = status;
    this.requestId = requestId;
  }
}

const DEFAULT_BASE_URL = 'http://localhost:4000';

function newRequestId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });

export class AskDocs {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: AskDocsOptions) {
    if (!options?.apiKey) throw new AskDocsError('INVALID_API_KEY', 'apiKey is required', 0);
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** Asks a question and waits for the whole answer. */
  async ask(question: string, options: AskOptions = {}): Promise<Answer> {
    const answer: Answer = { conversationId: '', messageId: '', answer: '', sources: [], answerable: false };
    for await (const event of this.stream(question, options)) {
      if (event.type === 'start') {
        answer.conversationId = event.conversationId;
        answer.messageId = event.messageId;
      } else if (event.type === 'delta') answer.answer += event.text;
      else if (event.type === 'sources') answer.sources = event.sources;
      else if (event.type === 'done') {
        answer.answerable = event.answerable;
        if (event.uncited) answer.uncited = true;
      }
    }
    return answer;
  }

  /** Asks a question and yields the answer as it is written. Throws AskDocsError on failure. */
  async *stream(question: string, options: AskOptions = {}): AsyncGenerator<ChatEvent> {
    const requestId = newRequestId(); // Same id on every retry, so a retry is never charged twice.
    const res = await this.request('/v1/chat', {
      method: 'POST',
      body: JSON.stringify({
        question,
        conversationId: options.conversationId,
        visitorId: options.visitorId,
        stream: true,
      }),
      requestId,
      signal: options.signal,
    });
    if (!res.body) throw new AskDocsError('NETWORK_ERROR', 'Empty response', res.status, requestId);
    for await (const msg of readSse(res.body, options.signal)) {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(msg.data);
      } catch {
        continue;
      }
      if (msg.event === 'error') {
        throw new AskDocsError(
          String(data.code),
          String(data.message),
          0,
          String(data.requestId ?? requestId),
        );
      }
      if (msg.event === 'start' || msg.event === 'delta' || msg.event === 'sources' || msg.event === 'done') {
        yield { type: msg.event, ...data } as ChatEvent;
      }
    }
  }

  async widgetConfig(options: { signal?: AbortSignal } = {}): Promise<WidgetConfig> {
    const res = await this.request('/v1/widget/config', { method: 'GET', signal: options.signal });
    return (await res.json()) as WidgetConfig;
  }

  async feedback(messageId: string, rating: 'up' | 'down', comment?: string): Promise<void> {
    await this.request(`/v1/messages/${encodeURIComponent(messageId)}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ rating, comment }),
    });
  }

  private async request(
    path: string,
    init: { method: string; body?: string; requestId?: string; signal?: AbortSignal | undefined },
  ): Promise<Response> {
    const requestId = init.requestId ?? newRequestId();
    let attempt = 0;
    for (;;) {
      let res: Response;
      try {
        res = await this.fetchImpl(this.baseUrl + path, {
          method: init.method,
          headers: {
            // The key goes in the header, never in the URL.
            authorization: `Bearer ${this.apiKey}`,
            'x-request-id': requestId,
            ...(init.body ? { 'content-type': 'application/json' } : {}),
          },
          body: init.body ?? null,
          signal: init.signal ?? null,
        });
      } catch (err) {
        if (init.signal?.aborted) throw err;
        if (attempt++ < this.maxRetries) {
          await sleep(250 * 2 ** attempt, init.signal);
          continue;
        }
        throw new AskDocsError('NETWORK_ERROR', (err as Error).message || 'Network error', 0, requestId);
      }
      if (res.ok) return res;
      if ((res.status === 429 || res.status >= 500) && attempt++ < this.maxRetries) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(
          Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 250 * 2 ** attempt,
          init.signal,
        );
        continue;
      }
      let code = `HTTP_${res.status}`;
      let message = res.statusText;
      try {
        const body = (await res.json()) as {
          error?: { code?: string; message?: string; requestId?: string };
        };
        code = body.error?.code ?? code;
        message = body.error?.message ?? message;
      } catch {
        // Not JSON.
      }
      throw new AskDocsError(code, message, res.status, requestId);
    }
  }
}
