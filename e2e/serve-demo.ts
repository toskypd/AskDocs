// Serves the built demo page like GitHub Pages does: only under /AskDocs/, plain files, no custom headers
// (so the page's Content-Security-Policy must come from its meta tag). Usage: node e2e/serve-demo.ts [port]
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';

const port = Number(process.argv[2] ?? 5190);
const root = resolve(import.meta.dirname, '../apps/demo/dist');
const BASE = '/AskDocs/';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  if (path === '/AskDocs') {
    res.writeHead(301, { location: BASE }).end();
    return;
  }
  if (!path.startsWith(BASE)) {
    res.writeHead(404).end('not found');
    return;
  }
  let file = resolve(root, path.slice(BASE.length));
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(404).end('not found');
    return;
  }
  try {
    if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(port, () => console.log(`demo on http://localhost:${port}${BASE}`));
