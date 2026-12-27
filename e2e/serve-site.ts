// Serves examples/sample-site on its own origin, like an owner's website.
// `?host=<app url>&key=<pk_...>` fills in the widget script tag, so tests need no file edits.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';

const port = Number(process.argv[2] ?? 5180);
const dir = resolve(import.meta.dirname, '../examples/sample-site');

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  const page = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!/^[a-z0-9-]+\.html$/.test(page)) {
    res.writeHead(404).end('not found');
    return;
  }
  try {
    let html = await readFile(resolve(dir, page), 'utf8');
    // Remember host and key in cookies, so links between sample pages keep the widget configured.
    const cookies = Object.fromEntries(
      (req.headers.cookie ?? '')
        .split(/;\s*/)
        .filter(Boolean)
        .map((c) => c.split('=') as [string, string]),
    );
    const host = url.searchParams.get('host') ?? (cookies.host ? decodeURIComponent(cookies.host) : null);
    const key = url.searchParams.get('key') ?? cookies.key ?? null;
    const setCookie = [
      host ? `host=${encodeURIComponent(host)}; Path=/` : '',
      key ? `key=${key}; Path=/` : '',
    ].filter(Boolean);
    if (host && /^https?:\/\/[a-z0-9.:-]+$/i.test(host))
      html = html.replaceAll('http://localhost:3000', host);
    if (key && /^pk_live_[0-9A-Za-z]{32}$/.test(key))
      html = html.replaceAll('pk_live_REPLACE_WITH_YOUR_KEY', key);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': setCookie }).end(html);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(port, () => console.log(`sample site on http://localhost:${port}`));
