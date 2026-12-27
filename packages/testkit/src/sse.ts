export interface SseEvent {
  event: string;
  // biome-ignore lint/suspicious/noExplicitAny: test helper, events are asserted field by field
  data: any;
}

/** Reads a whole SSE response into events (tests only; the SDK has the production parser). */
export async function readSse(
  res: Response,
  onEvent?: (e: SseEvent, all: SseEvent[]) => boolean | undefined,
): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const lines = raw.split('\n').filter((l) => !l.startsWith(':'));
      const event = lines.find((l) => l.startsWith('event: '))?.slice(7);
      const data = lines
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice(6))
        .join('\n');
      if (event) {
        const e = { event, data: data ? JSON.parse(data) : null };
        events.push(e);
        if (onEvent?.(e, events) === false) {
          await reader.cancel();
          return events;
        }
      }
      idx = buffer.indexOf('\n\n');
    }
  }
  return events;
}

export function answerText(events: SseEvent[]): string {
  return events
    .filter((e) => e.event === 'delta')
    .map((e) => e.data.text)
    .join('');
}
