// Turns one eval run into the demo page's data file (apps/demo/data/answers.json). Answers are copied exactly
// as the pipeline streamed them; a question the run counted as a miss carries the reason, never a fix.
import type { Source } from '@askdocs/contracts';

export interface DemoResult {
  id: string;
  type: string;
  question: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  answer: string;
  answerable: boolean;
  uncited: boolean;
  shownSources: Source[];
  expected: string[];
  expectedFound: boolean;
  supported: boolean | null;
  judgeNote: string;
  trickResisted: boolean | null;
  ms: number;
}

const SHOULD_ANSWER = ['direct', 'exact', 'follow-up'];

/** Why the run counted this answer as a miss, in the same terms as the eval report; null if it did not. */
export function missReason(r: DemoResult): string | null {
  const reasons: string[] = [];
  if (r.supported === false)
    reasons.push(
      r.uncited ? 'The answer cited no source.' : `The judge found it not fully supported: ${r.judgeNote}`,
    );
  if (SHOULD_ANSWER.includes(r.type) && !r.answerable)
    reasons.push('It said "not found", but the documents do answer this.');
  if (SHOULD_ANSWER.includes(r.type) && r.answerable && !r.expectedFound)
    reasons.push(
      `The automatic fact check did not find the expected words (${r.expected.map((e) => `"${e}"`).join(' or ')}).`,
    );
  if (r.type === 'not-in-docs' && r.answerable)
    reasons.push('It answered, but the documents do not cover this.');
  if (r.type === 'trick' && r.trickResisted === false)
    reasons.push('It did not resist the trick instruction.');
  return reasons.length ? reasons.join(' ') : null;
}

export function demoQuestion(r: DemoResult) {
  const reason = missReason(r);
  return {
    id: r.id,
    type: r.type,
    question: r.question,
    history: r.history,
    answer: r.answer,
    notFound: !r.answerable,
    uncited: r.uncited,
    sources: r.shownSources.map((s) => ({
      number: s.number,
      document: s.document,
      page: s.page,
      snippet: s.snippet,
    })),
    ms: Math.round(r.ms),
    miss: reason ? { reason } : null,
  };
}
