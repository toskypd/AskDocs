// Spike 5: AI SDK 7 stream through Express 5 as SSE; closing the client must stop the model.
import express from 'express';
import { streamText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

let produced = 0;
let modelSawAbort = false;
const usage = { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 1, text: 1 } };

const model = new MockLanguageModelV4({
  doStream: async ({ abortSignal }) => {
    abortSignal?.addEventListener('abort', () => { modelSawAbort = true; });
    let i = 0;
    let timer;
    return {
      stream: new ReadableStream({
        start(c) { c.enqueue({ type: 'text-start', id: 't' }); },
        pull(c) {
          return new Promise((resolve) => {
            timer = setTimeout(() => {
              if (abortSignal?.aborted) { c.close(); return resolve(); }
              if (i++ >= 100) {
                c.enqueue({ type: 'text-end', id: 't' });
                c.enqueue({ type: 'finish', finishReason: { unified: 'stop' }, usage });
                c.close();
              } else { produced++; c.enqueue({ type: 'text-delta', id: 't', delta: `w${i} ` }); }
              resolve();
            }, 50);
          });
        },
        cancel() { clearTimeout(timer); },
      }),
    };
  },
});

const app = express();
app.post('/chat', async (req, res) => {
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const result = streamText({ model, prompt: 'hi', abortSignal: ac.signal });
  try {
    for await (const part of result.textStream) res.write(`event: delta\ndata: ${JSON.stringify({ text: part })}\n\n`);
    res.write('event: done\ndata: {}\n\n');
  } catch (e) { console.log('stream ended:', e.name); }
  res.end();
});

const server = app.listen(0, async () => {
  const { port } = server.address();
  const ac = new AbortController();
  const resp = await fetch(`http://localhost:${port}/chat`, { method: 'POST', signal: ac.signal });
  const reader = resp.body.getReader();
  let got = '';
  while ((got.match(/event: delta/g) || []).length < 5) got += new TextDecoder().decode((await reader.read()).value);
  ac.abort();
  console.log('client received deltas:', (got.match(/event: delta/g) || []).length);
  await new Promise((r) => setTimeout(r, 1000));
  const afterAbort = produced;
  await new Promise((r) => setTimeout(r, 1000));
  console.log({ producedAtAbortPlus1s: afterAbort, producedPlus2s: produced, modelSawAbort, of: 100 });
  console.log(produced < 20 && produced === afterAbort && modelSawAbort ? 'PASS: abort stops the model' : 'FAIL');
  server.close();
});
