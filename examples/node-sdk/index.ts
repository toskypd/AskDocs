// Ask your DocChat assistant from your own server.
//   DOCCHAT_KEY=sk_live_... DOCCHAT_URL=http://localhost:4000 node examples/node-sdk/index.ts "How do refunds work?"
import { DocChat, DocChatError } from '@docchat/sdk';

const apiKey = process.env.DOCCHAT_KEY;
if (!apiKey) {
  console.error('Set DOCCHAT_KEY to a secret key (sk_live_...) from the Embed screen.');
  process.exit(1);
}
const client = new DocChat({ apiKey, baseUrl: process.env.DOCCHAT_URL ?? 'http://localhost:4000' });
const question = process.argv[2] ?? 'What can you help me with?';

try {
  // Streaming: print the answer as it is written.
  let conversationId: string | undefined;
  for await (const event of client.stream(question)) {
    if (event.type === 'start') conversationId = event.conversationId;
    if (event.type === 'delta') process.stdout.write(event.text);
    if (event.type === 'sources') {
      console.log('\n\nSources:');
      for (const s of event.sources)
        console.log(`  [${s.number}] ${s.document}${s.page ? `, page ${s.page}` : ''}`);
    }
    if (event.type === 'done' && !event.answerable) console.log('\n(The documents do not cover this.)');
  }

  // Whole answer at once, continuing the same conversation so follow-ups work.
  const followUp = await client.ask('Can you say that more briefly?', { conversationId });
  console.log(`\nFollow-up: ${followUp.answer}`);
} catch (err) {
  if (err instanceof DocChatError)
    console.error(`\nError ${err.code}: ${err.message} (request ${err.requestId})`);
  else throw err;
  process.exit(1);
}
