import { describe, expect, it } from 'vitest';
import { createMetrics } from './metrics.ts';

describe('metrics', () => {
  it('renders counters and summaries in Prometheus text format', () => {
    const m = createMetrics();
    m.chatAnswers.inc({ outcome: 'answered' });
    m.chatAnswers.inc({ outcome: 'answered' });
    m.chatAnswers.inc({ outcome: 'not_found' });
    m.chatStepMs.observe(12.5, { step: 'search' });
    m.chatStepMs.observe(7.5, { step: 'search' });
    const text = m.registry.render();
    expect(text).toContain('# TYPE askdocs_chat_answers_total counter');
    expect(text).toContain('askdocs_chat_answers_total{outcome="answered"} 2');
    expect(text).toContain('askdocs_chat_answers_total{outcome="not_found"} 1');
    expect(text).toContain('askdocs_chat_step_ms_count{step="search"} 2');
    expect(text).toContain('askdocs_chat_step_ms_sum{step="search"} 20');
  });

  it('escapes label values', () => {
    const m = createMetrics();
    m.errors.inc({ code: 'a"b\\c' });
    expect(m.registry.render()).toContain('code="a\\"b\\\\c"');
  });
});
