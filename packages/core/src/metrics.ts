/**
 * A tiny in-process metrics registry that renders the Prometheus text format.
 * Counters and summaries (count + sum) only: enough for rates, error ratios and average step times.
 */
type Labels = Record<string, string>;

const key = (labels: Labels) =>
  Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`)
    .join(',');

class Counter {
  readonly values = new Map<string, number>();
  readonly name: string;
  readonly help: string;
  constructor(name: string, help: string) {
    this.name = name;
    this.help = help;
  }
  inc(labels: Labels = {}, by = 1) {
    const k = key(labels);
    this.values.set(k, (this.values.get(k) ?? 0) + by);
  }
  render(): string[] {
    return [
      `# HELP ${this.name} ${this.help}`,
      `# TYPE ${this.name} counter`,
      ...[...this.values].map(([k, v]) => `${this.name}${k ? `{${k}}` : ''} ${v}`),
    ];
  }
}

class Summary {
  readonly values = new Map<string, { count: number; sum: number }>();
  readonly name: string;
  readonly help: string;
  constructor(name: string, help: string) {
    this.name = name;
    this.help = help;
  }
  observe(value: number, labels: Labels = {}) {
    const k = key(labels);
    const v = this.values.get(k) ?? { count: 0, sum: 0 };
    v.count++;
    v.sum += value;
    this.values.set(k, v);
  }
  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} summary`];
    for (const [k, v] of this.values) {
      const l = k ? `{${k}}` : '';
      lines.push(
        `${this.name}_count${l} ${v.count}`,
        `${this.name}_sum${l} ${Math.round(v.sum * 1000) / 1000}`,
      );
    }
    return lines;
  }
}

export class Metrics {
  private readonly all: (Counter | Summary)[] = [];
  counter(name: string, help: string) {
    const c = new Counter(name, help);
    this.all.push(c);
    return c;
  }
  summary(name: string, help: string) {
    const s = new Summary(name, help);
    this.all.push(s);
    return s;
  }
  render(): string {
    return `${this.all.flatMap((m) => m.render()).join('\n')}\n`;
  }
}

/** Metrics for one process. Shared names so the API and worker dashboards line up. */
export function createMetrics() {
  const m = new Metrics();
  return {
    registry: m,
    httpRequests: m.counter(
      'askdocs_http_requests_total',
      'HTTP requests by method, route group and status class.',
    ),
    chatAnswers: m.counter(
      'askdocs_chat_answers_total',
      'Chat answers by outcome: answered, uncited, not_found, small_talk, failed, cancelled.',
    ),
    chatStepMs: m.summary(
      'askdocs_chat_step_ms',
      'Time per chat step in milliseconds (rewrite, embed, search, rerank, first_token, total).',
    ),
    llmTokens: m.counter('askdocs_llm_tokens_total', 'LLM tokens by direction (input, output) and model.'),
    errors: m.counter('askdocs_errors_total', 'Errors by area and code.'),
    documentJobs: m.counter(
      'askdocs_document_jobs_total',
      'Document jobs by result: ready, superseded, failed_permanent, failed_temporary.',
    ),
    documentStepMs: m.summary(
      'askdocs_document_step_ms',
      'Time per document step in milliseconds (parse, chunk, embed, index, total).',
    ),
  };
}
export type AppMetrics = ReturnType<typeof createMetrics>;
