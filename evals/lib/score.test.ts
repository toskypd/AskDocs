import { describe, expect, it } from 'vitest';
import { supportCounts } from './score.ts';

describe('supportCounts', () => {
  it('counts an answer that cites no source as unsupported, and reports how many there were', () => {
    const counts = supportCounts([
      { answerable: true, citedCount: 2, supported: true },
      { answerable: true, citedCount: 1, supported: false },
      { answerable: true, citedCount: 0, supported: null }, // answered, but cited nothing
      { answerable: false, citedCount: 0, supported: null }, // "not found": not an answer
    ]);
    expect(counts).toEqual({ supported: 1, total: 3, uncited: 1 });
  });

  it('is empty when nothing was answered', () => {
    expect(supportCounts([{ answerable: false, citedCount: 0, supported: null }])).toEqual({
      supported: 0,
      total: 0,
      uncited: 0,
    });
  });
});
