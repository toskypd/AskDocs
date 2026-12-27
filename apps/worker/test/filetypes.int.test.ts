import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack } from './stack.ts';

// The real Python service. Build it first: `docker build -t docchat-docs-ai:dev services/docs-ai`.
const IMAGE = process.env.DOCS_AI_IMAGE ?? 'docchat-docs-ai:dev';
const TOKEN = 'test-docs-ai-token-0123456789abcdef';
const FIXTURES = resolve(import.meta.dirname, '../../../packages/testkit/fixtures');

let docsAi: StartedTestContainer;
let stack: Awaited<ReturnType<typeof startStack>>;

beforeAll(async () => {
  docsAi = await new GenericContainer(IMAGE)
    .withEnvironment({ DOCS_AI_TOKEN: TOKEN })
    .withExposedPorts(8000)
    .withWaitStrategy(Wait.forHttp('/health', 8000).forStatusCode(200).withStartupTimeout(300_000))
    .start();
  stack = await startStack({ docsAiUrl: `http://${docsAi.getHost()}:${docsAi.getMappedPort(8000)}` });
}, 400_000);
afterAll(async () => {
  await stack?.stop();
  await docsAi?.stop();
});

const cases = [
  ['sample.pdf', '30 days'],
  ['sample.docx', 'ERR-4012'],
  ['sample.pptx', 'one business day'],
  ['sample.html', '5 working days'],
  ['sample.md', 'public holidays'],
  ['sample.txt', 'within 14 days'],
  ['sample.png', '9am to 5pm'],
  ['sample.jpg', 'two years'],
] as const;

describe('every supported file type reaches ready (real parser)', () => {
  it.each(cases)('%s', { timeout: 240_000 }, async (file, expected) => {
    const projectId = await stack.createProject(file);
    const up = await stack.upload(projectId, file, await readFile(resolve(FIXTURES, file)));
    expect(up.status).toBe(202);
    const doc = await stack.waitFor(projectId, up.json.document.id, ['ready', 'failed'], 220_000);
    expect(doc.errorMessage).toBeNull();
    expect(doc.status).toBe('ready');
    const texts = await stack.deps.db.chunk.findMany({
      where: { documentId: doc.id },
      select: { text: true },
    });
    expect(texts.map((t) => t.text).join('\n')).toContain(expected);
  });

  it('the PDF table survives as a table in the chunk text', async () => {
    const chunk = await stack.deps.db.chunk.findFirst({ where: { text: { contains: 'Monthly price' } } });
    expect(chunk?.text).toMatch(/\|\s*Pro\s*\|\s*\$29\s*\|/);
  });
});
