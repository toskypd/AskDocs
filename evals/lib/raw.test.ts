import { describe, expect, it } from 'vitest';
import { rawProblems } from './raw.ts';

describe('rawProblems', () => {
  it('passes an answer shown exactly as the model wrote it, with real sources', () => {
    const raw = 'The Team plan costs $39 per month [1]. Annual billing saves 15% [1][2].';
    expect(rawProblems({ raw, offered: 3, shown: raw })).toEqual([]);
  });

  it('ignores "not found" replies and questions stopped before any model call', () => {
    expect(rawProblems({ raw: 'NO_ANSWER', offered: 2, shown: "I couldn't find that." })).toEqual([]);
    expect(rawProblems({ raw: '', offered: 0, shown: "I couldn't find that." })).toEqual([]);
  });

  it('flags a citation of a source that was not offered, and the text the clean-up left', () => {
    // The two cases from the review of pull request #6.
    expect(
      rawProblems({ raw: 'Refunds [9]take 5 days [1].', offered: 2, shown: 'Refundstake 5 days [1].' }),
    ).toEqual([
      'cites a source that does not exist: [9] (2 offered)',
      'the citation clean-up changed the text',
    ]);
    expect(rawProblems({ raw: 'It is free [9] [1].', offered: 1, shown: 'It is free [1].' })).toEqual([
      'cites a source that does not exist: [9] (1 offered)',
      'the citation clean-up changed the text',
    ]);
  });

  it('flags spacing problems in the shown answer', () => {
    expect(rawProblems({ raw: 'Yes [1]and no.', offered: 1, shown: 'Yes [1]and no.' })).toEqual([
      'a citation is stuck to the next word',
    ]);
    expect(rawProblems({ raw: 'Yes  [1] .', offered: 1, shown: 'Yes  [1] .' })).toEqual([
      'a double space',
      'a space before punctuation',
    ]);
  });
});
