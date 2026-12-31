/** How an answered question counts towards "Answer supported by sources". */
export interface SupportInput {
  answerable: boolean;
  /** Sources the answer cited. */
  citedCount: number;
  /** The judge's verdict; null when it was not judged. */
  supported: boolean | null;
}

/**
 * Every answer counts, including one that cites no source: it cannot be shown to be supported, so it counts
 * as unsupported (instead of dropping out of the total). "Not found" replies are not answers.
 */
export function supportCounts(results: SupportInput[]) {
  const answered = results.filter((r) => r.answerable);
  return {
    supported: answered.filter((r) => r.citedCount > 0 && r.supported === true).length,
    total: answered.length,
    uncited: answered.filter((r) => r.citedCount === 0).length,
  };
}
