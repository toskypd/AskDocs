/** One Server-Sent Event. */
export interface SseMessage {
  event: string;
  data: string;
}

/**
 * Incremental SSE parser. Feed it raw bytes as they arrive; it copes with characters, lines and
 * events split across network chunks, CRLF line endings, comments and multi-line data.
 */
export class SseParser {
  private decoder = new TextDecoder();
  private buffer = '';
  private event = '';
  private data: string[] = [];

  push(chunk: Uint8Array | string): SseMessage[] {
    // stream: true keeps a multi-byte character that is split across chunks until it is complete.
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    return this.drain();
  }

  /** Call when the stream ends, to flush a final event without a trailing blank line. */
  end(): SseMessage[] {
    this.buffer += this.decoder.decode();
    const out = this.drain();
    if (this.buffer) {
      this.line(this.buffer);
      this.buffer = '';
    }
    const last = this.dispatch();
    return last ? [...out, last] : out;
  }

  private drain(): SseMessage[] {
    const out: SseMessage[] = [];
    for (;;) {
      const i = this.buffer.search(/\r\n|\r|\n/);
      if (i === -1) break;
      // A lone '\r' at the very end might be the first half of '\r\n'; wait for more.
      if (this.buffer[i] === '\r' && i === this.buffer.length - 1) break;
      const line = this.buffer.slice(0, i);
      this.buffer = this.buffer.slice(i + (this.buffer.startsWith('\r\n', i) ? 2 : 1));
      if (line === '') {
        const msg = this.dispatch();
        if (msg) out.push(msg);
      } else {
        this.line(line);
      }
    }
    return out;
  }

  private line(line: string) {
    if (line.startsWith(':')) return; // comment / keep-alive
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.event = value;
    else if (field === 'data') this.data.push(value);
  }

  private dispatch(): SseMessage | null {
    if (this.data.length === 0 && !this.event) return null;
    const msg = { event: this.event || 'message', data: this.data.join('\n') };
    this.event = '';
    this.data = [];
    return msg;
  }
}

/** Reads a fetch Response body as SSE messages. */
export async function* readSse(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SseMessage> {
  const reader = body.getReader();
  const parser = new SseParser();
  const onAbort = () => reader.cancel().catch(() => undefined);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      yield* parser.push(value);
    }
    yield* parser.end();
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}
