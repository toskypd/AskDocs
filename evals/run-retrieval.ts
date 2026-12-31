// Retrieval quality: right source in top 6, mean reciprocal rank and time, for three setups on the
// same questions. Also suggests MIN_RERANK_SCORE from the score gap between answerable and
// not-in-docs questions. Usage: node --env-file=.env evals/run-retrieval.ts [--split tune|holdout|all]
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { retrieve } from '@askdocs/api/retrieve';
import { buildRewritePrompt, CHAT_SETTINGS } from '@askdocs/core';
import { generateText, Output } from 'ai';
import { z } from 'zod';
import { argValue, loadQuestions, ROOT, setup } from './lib/setup.ts';

const SETUPS = [
  { name: 'Vector search only', mode: 'dense', rerank: false },
  { name: 'Vector and keyword search', mode: 'hybrid', rerank: false },
  { name: 'Vector, keyword and reranking', mode: 'hybrid', rerank: true },
] as const;

const split = argValue('split', 'tune');
const s = await setup();
const questions = await loadQuestions(split);
console.error(
  `corpus: ${s.chunkCount} chunks; provider: ${s.ai.provider}; split: ${split}; questions: ${questions.length}`,
);

async function searchQuery(q: (typeof questions)[number]) {
  if (!q.history.length) return q.question;
  try {
    const { output } = await generateText({
      model: s.ai.rewriteModel.model,
      output: Output.object({ schema: z.object({ standaloneQuestion: z.string() }) }),
      prompt: buildRewritePrompt(q.history, q.question),
      temperature: 0,
      abortSignal: AbortSignal.timeout(CHAT_SETTINGS.rewriteTimeoutMs * 3),
    });
    return output.standaloneQuestion;
  } catch {
    return q.question;
  }
}

const withSource = questions.filter((q) => q.source);
const rows: Record<string, { hits: number; rr: number; ms: number; n: number; misses: string[] }> = {};
const rewritten: Record<string, string> = {};
for (const q of withSource) rewritten[q.id] = await searchQuery(q);

for (const setupDef of SETUPS) {
  const r = { hits: 0, rr: 0, ms: 0, n: 0, misses: [] as string[] };
  for (const q of withSource) {
    const started = performance.now();
    const found = await retrieve({ ...s, logger: s.logger }, s.project.id, rewritten[q.id] as string, {
      mode: setupDef.mode,
      rerank: setupDef.rerank,
      keep: 6,
    });
    r.ms += performance.now() - started;
    r.n++;
    const rank = found.chunks.findIndex((c) => c.documentName === q.source) + 1;
    if (rank > 0) {
      r.hits++;
      r.rr += 1 / rank;
    } else r.misses.push(`${q.id} (${q.type}): ${q.question}`);
  }
  rows[setupDef.name] = r;
}

// Score gap for the "not found" cutoff: best reranker score per question.
const scores: { id: string; type: string; top: number }[] = [];
for (const q of questions.filter((x) => x.type !== 'trick')) {
  const found = await retrieve(
    { ...s, logger: s.logger },
    s.project.id,
    q.source ? (rewritten[q.id] as string) : q.question,
    { keep: 1 },
  );
  // Search (RRF) scores are on another scale; mixing them in would skew the suggested cutoff.
  if (!found.reranked) {
    console.error(`warning: reranking failed for ${q.id}; left out of the score gap`);
    continue;
  }
  scores.push({ id: q.id, type: q.type, top: found.chunks[0]?.score ?? Number.NEGATIVE_INFINITY });
}
const answerable = scores
  .filter((x) => x.type !== 'not-in-docs')
  .map((x) => x.top)
  .sort((a, b) => a - b);
const unanswerable = scores
  .filter((x) => x.type === 'not-in-docs')
  .map((x) => x.top)
  .sort((a, b) => a - b);
// Highest cutoff that wrongly rejects at most 5% of answerable questions.
const allowedMisses = Math.floor(answerable.length * 0.05);
const suggested =
  answerable[allowedMisses] !== undefined
    ? Number(((answerable[allowedMisses] as number) - 1e-3).toFixed(3))
    : undefined;
const caught = suggested === undefined ? 0 : unanswerable.filter((v) => v < suggested).length;

const lines = [
  `Split: ${split}. Questions with a known source: ${withSource.length}. Provider: ${s.ai.provider} (embedding ${s.ai.embedding.modelId}, reranker ${s.ai.reranker.model}).`,
  '',
  '| Setup | Right source in top 6 | Mean reciprocal rank | Average time |',
  '| --- | --- | --- | --- |',
  ...SETUPS.map((d) => {
    const r = rows[d.name] as (typeof rows)[string];
    return `| ${d.name} | ${((100 * r.hits) / r.n).toFixed(1)}% (${r.hits}/${r.n}) | ${(r.rr / r.n).toFixed(3)} | ${Math.round(r.ms / r.n)} ms |`;
  }),
  '',
  `Reranker top scores. Answerable (${answerable.length}): min ${answerable[0]?.toFixed(3)}, median ${answerable[Math.floor(answerable.length / 2)]?.toFixed(3)}. Not in documents (${unanswerable.length}): max ${unanswerable.at(-1)?.toFixed(3)}, median ${unanswerable[Math.floor(unanswerable.length / 2)]?.toFixed(3)}.`,
  `Suggested MIN_RERANK_SCORE (wrongly rejects at most 5% of answerable): ${suggested} — would catch ${caught}/${unanswerable.length} not-in-docs questions before the LLM.`,
  '',
  'Misses (vector, keyword and reranking):',
  ...(rows['Vector, keyword and reranking']?.misses.length
    ? rows['Vector, keyword and reranking'].misses
    : ['none']
  ).map((m) => `- ${m}`),
];
console.log(lines.join('\n'));
// results/ is ignored by git, so a fresh clone does not have it.
await mkdir(join(ROOT, 'results'), { recursive: true });
await writeFile(
  join(ROOT, `results/retrieval-${split}-${s.ai.provider}.json`),
  JSON.stringify({ split, rows, scores, suggested, rewritten }, null, 2),
);
await s.close();
