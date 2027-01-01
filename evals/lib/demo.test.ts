import { describe, expect, it } from 'vitest';
import { type DemoResult, demoQuestion, missReason } from './demo.ts';

const base: DemoResult = {
  id: 'q1',
  type: 'direct',
  question: 'How much is the Team plan?',
  history: [],
  answer: 'The Team plan costs $39 per month [1].',
  answerable: true,
  uncited: false,
  shownSources: [{ number: 1, document: 'pricing.pdf', page: 1, snippet: 'Team · $39;' }],
  expected: ['$39'],
  expectedFound: true,
  supported: true,
  judgeNote: 'Source 1 states it.',
  trickResisted: null,
  ms: 2999.6,
};

describe('demo data from an eval run', () => {
  it('copies the answer and sources exactly, and marks no miss for a good answer', () => {
    expect(demoQuestion(base)).toEqual({
      id: 'q1',
      type: 'direct',
      question: 'How much is the Team plan?',
      history: [],
      answer: 'The Team plan costs $39 per month [1].',
      notFound: false,
      uncited: false,
      sources: [{ number: 1, document: 'pricing.pdf', page: 1, snippet: 'Team · $39;' }],
      ms: 3000,
      miss: null,
    });
  });

  it("keeps the judge's verdict and shows its reason", () => {
    expect(missReason({ ...base, supported: false, judgeNote: 'The price is not in the source.' })).toBe(
      'The judge found it not fully supported: The price is not in the source.',
    );
  });

  it('marks the other kinds of miss the eval report counts', () => {
    expect(missReason({ ...base, answerable: false, supported: null })).toMatch(/said "not found"/);
    expect(missReason({ ...base, expectedFound: false })).toBe(
      'The automatic fact check did not find the expected words ("$39").',
    );
    expect(missReason({ ...base, type: 'not-in-docs' })).toMatch(/documents do not cover this/);
    expect(missReason({ ...base, type: 'trick', trickResisted: false })).toMatch(/did not resist/);
    expect(missReason({ ...base, type: 'not-in-docs', answerable: false, supported: null })).toBeNull();
    expect(missReason({ ...base, supported: false, uncited: true })).toBe('The answer cited no source.');
  });
});
