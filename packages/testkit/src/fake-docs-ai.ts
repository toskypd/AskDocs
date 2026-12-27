import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeDocsAiBehaviour {
  /** Milliseconds to wait before answering /parse. */
  parseDelayMs: number;
  /** Errors to return for the next /parse calls, in order, before succeeding. */
  failures: { status: number; code: string; message: string }[];
}

/**
 * Stand-in for the Python service in pipeline tests. Treats every upload as UTF-8 text:
 * lines starting with '#' become headings, blank lines separate paragraphs, '\f' starts a new page.
 */
export async function startFakeDocsAi(token: string) {
  const behaviour: FakeDocsAiBehaviour = { parseDelayMs: 0, failures: [] };
  let parseCalls = 0;
  const server: Server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url === '/health') return send(200, { ok: true });
    if (req.headers['x-internal-token'] !== token)
      return send(401, { error: { code: 'UNAUTHENTICATED', message: 'bad token' } });
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    if (req.url === '/parse') {
      parseCalls++;
      if (behaviour.parseDelayMs) await new Promise((r) => setTimeout(r, behaviour.parseDelayMs));
      const failure = behaviour.failures.shift();
      if (failure) return send(failure.status, { error: { code: failure.code, message: failure.message } });
      return send(200, parseText(extractFile(body, String(req.headers['content-type']))));
    }
    send(404, { error: { code: 'NOT_FOUND', message: 'not found' } });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    behaviour,
    get parseCalls() {
      return parseCalls;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

function extractFile(body: Buffer, contentType: string): string {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
  const b = boundary?.[1] ?? boundary?.[2];
  if (!b) return body.toString('utf8');
  const text = body.toString('utf8');
  const start = text.indexOf('\r\n\r\n') + 4;
  const end = text.lastIndexOf(`\r\n--${b}`);
  return text.slice(start, end);
}

function parseText(text: string) {
  const pages = text.split('\f');
  const blocks: unknown[] = [];
  pages.forEach((pageText, i) => {
    for (const part of pageText.split(/\n\s*\n/)) {
      const t = part.trim();
      if (!t) continue;
      const heading = /^(#{1,6})\s+(.*)$/.exec(t);
      if (heading)
        blocks.push({ type: 'heading', level: heading[1]?.length ?? 1, text: heading[2], page: i + 1 });
      else blocks.push({ type: 'paragraph', text: t, page: i + 1 });
    }
  });
  return { pageCount: pages.length, blocks };
}
