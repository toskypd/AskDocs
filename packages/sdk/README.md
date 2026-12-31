# AskDocs SDK

TypeScript client for a AskDocs assistant. No runtime dependencies; uses the built-in `fetch` (Node.js 20+, Deno, Bun, browsers).

> Not published to npm yet. Use it from this repository (`workspace:*`) for now.

```ts
import { AskDocs } from '@askdocs/sdk';

const client = new AskDocs({ apiKey: process.env.ASKDOCS_KEY!, baseUrl: 'https://chat.example.com' });

// Whole answer
const answer = await client.ask('How do refunds work?');
console.log(answer.answer, answer.sources);

// Streaming
for await (const event of client.stream('How do refunds work?')) {
  if (event.type === 'delta') process.stdout.write(event.text);
}

// Follow-ups: pass the conversation id back
await client.ask('And for annual plans?', { conversationId: answer.conversationId });
```

- Use a **secret key** (`sk_`) on servers. In browsers, use a **publishable key** (`pk_`) on a website listed under Allowed websites. Secret keys are refused from browsers.
- The key is sent in the `Authorization` header, never in the URL.
- `AbortSignal` is supported: `client.ask(q, { signal })`.
- Errors are `AskDocsError` with `code` (for example `QUOTA_EXCEEDED`, `RATE_LIMITED`, `INVALID_API_KEY`), `status` and `requestId`.
- Network errors and `429`/`5xx` answers are retried (twice by default) **only before the answer starts**, with the same request id, so a retry is never charged twice.

Events from `stream()`: `start` (`conversationId`, `messageId`), `delta` (`text`), `sources` (`sources`: `{ number, document, page, snippet }[]`, only those cited), `done` (`answerable`, and `uncited: true` when the answer cites no source). `ask()` returns the same fields; show a note when `uncited` is set, because no source backs that answer.
