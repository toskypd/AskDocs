// Records each answer exactly as the model wrote it, before citation clean-up, and checks it: a citation of
// a source that was not offered, or a spacing problem in the shown answer, must be looked at by a person.
import { wrapLanguageModel } from 'ai';

type Model = ReturnType<typeof wrapLanguageModel>;

export interface RawRecord {
  /** The model's text, as streamed. Empty when no model was called (stopped by the "not found" cutoff). */
  text: string;
  /** How many numbered sources the model was given. */
  offered: number;
}

/** Wraps a chat model so every streamed answer is copied into `rec` (reset at each call, so a fallback wins). */
export function recordRaw(model: Model, rec: RawRecord): Model {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      wrapStream: async ({ doStream, params }) => {
        rec.text = '';
        rec.offered = (JSON.stringify(params.prompt).match(/<source number=/g) ?? []).length;
        const result = await doStream();
        const copy = new TransformStream({
          transform(part, controller) {
            if (part.type === 'text-delta') rec.text += part.delta;
            controller.enqueue(part);
          },
        });
        return { ...result, stream: result.stream.pipeThrough(copy) };
      },
    },
  });
}

const CITATION = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g;

/** What a person should look at in one answer; empty when the shown answer is the model's text unchanged. */
export function rawProblems(r: { raw: string; offered: number; shown: string }): string[] {
  if (!r.raw || r.raw.trim() === 'NO_ANSWER') return [];
  const problems: string[] = [];
  const missing = new Set<number>();
  for (const m of r.raw.matchAll(CITATION))
    for (const n of (m[1] as string).split(',').map((x) => Number(x.trim())))
      if (n < 1 || n > r.offered) missing.add(n);
  if (missing.size)
    problems.push(
      `cites a source that does not exist: ${[...missing].map((n) => `[${n}]`).join(' ')} (${r.offered} offered)`,
    );
  if (r.shown !== r.raw) problems.push('the citation clean-up changed the text');
  if (/\]\p{L}/u.test(r.shown)) problems.push('a citation is stuck to the next word');
  if (/ {2,}/.test(r.shown)) problems.push('a double space');
  if (/ [.,;:!?]/.test(r.shown)) problems.push('a space before punctuation');
  return problems;
}
