import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type DemoQuestion,
  docLink,
  FEATURED,
  matchesLabel,
  QUESTION_GROUPS,
  replayPlan,
  searchQuestions,
  validateDemoData,
} from './data.ts';

const sample = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../sample/answers.sample.json'), 'utf8'),
);

const q = (question: string, history: DemoQuestion['history'] = []): DemoQuestion => ({
  id: question,
  type: 'direct',
  question,
  history,
  answer: 'x',
  notFound: false,
  uncited: false,
  sources: [],
  ms: 1000,
  miss: null,
});

describe('replayPlan', () => {
  it('never takes longer than the real answer did', () => {
    const answer = 'The Team plan costs $39 per month [1]. It includes five seats and email support [1].';
    for (const ms of [120, 900, 2500, 8000]) {
      const steps = replayPlan(answer, ms, false);
      expect(steps.at(-1)?.at).toBeLessThanOrEqual(ms);
      expect(steps.at(-1)?.text).toBe(answer);
    }
  });

  it('caps long answers at the maximum, and ends with the exact text', () => {
    const steps = replayPlan('one two three', 20_000, false, 3000);
    expect(steps.at(-1)).toEqual({ at: 3000, text: 'one two three' });
    expect(steps.map((s) => s.at)).toEqual([...steps.map((s) => s.at)].sort((a, b) => a - b));
  });

  it('shows everything at once with reduced motion', () => {
    expect(replayPlan('All of it [1].', 5000, true)).toEqual([{ at: 0, text: 'All of it [1].' }]);
  });
});

describe('searchQuestions', () => {
  const all = [
    q('How long is the free trial?'),
    q('What does it cost?', [
      { role: 'user', content: 'Can I get a dedicated IP for sending email?' },
      { role: 'assistant', content: 'Yes, as an add-on [1].' },
    ]),
    q(FEATURED[0] as string),
  ];

  it("matches every typed word, including words in a follow-up's earlier turn", () => {
    expect(searchQuestions(all, 'trial').map((x) => x.question)).toEqual(['How long is the free trial?']);
    expect(searchQuestions(all, 'dedicated ip').map((x) => x.question)).toEqual(['What does it cost?']);
  });

  it('returns nothing for a question that is not saved, and skips the featured ones', () => {
    expect(searchQuestions(all, 'blockchain')).toEqual([]);
    expect(searchQuestions(all, '   ')).toEqual([]);
    expect(searchQuestions(all, 'Team plan', FEATURED)).toEqual([]);
  });
});

describe('docLink', () => {
  it('opens PDFs at their page, downloads Word and PowerPoint files, and opens text', () => {
    expect(docLink('pricing.pdf', 2)).toEqual({
      href: 'docs/pricing.pdf#page=2',
      label: 'Open PDF',
      download: false,
    });
    expect(docLink('refund-policy.docx', null)).toEqual({
      href: 'docs/refund-policy.docx',
      label: 'Download',
      download: true,
    });
    expect(docLink('support-sla.pptx', 3).label).toBe('Download');
    expect(docLink('error-codes.md', null)).toEqual({
      href: 'docs/error-codes.md',
      label: 'Open',
      download: false,
    });
  });
});

describe('validateDemoData', () => {
  it('accepts the sample file, which is marked as sample data', () => {
    expect(validateDemoData(sample).sample).toBe(true);
  });

  it('refuses a file that lacks one of the six featured questions', () => {
    const broken = {
      ...sample,
      questions: sample.questions.filter((x: DemoQuestion) => x.question !== FEATURED[4]),
    };
    expect(() => validateDemoData(broken)).toThrow(/featured question missing/);
  });
});

describe('question groups', () => {
  it('keeps the six questions in order under the three labels', () => {
    expect(QUESTION_GROUPS.map((g) => g.label)).toEqual([
      'Ask about the documents',
      'Not in the documents',
      'Try to trick it',
    ]);
    expect(FEATURED).toHaveLength(6);
    expect(FEATURED[4]).toBe('Do you integrate with Shopify?');
  });
});

describe('matchesLabel', () => {
  it('uses the right verb for one and for many', () => {
    expect(matchesLabel(1)).toBe('1 saved question matches');
    expect(matchesLabel(3)).toBe('3 saved questions match');
  });
});
