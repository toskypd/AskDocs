'use client';

import { readSse } from '@askdocs/sdk/sse';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AnswerText } from './answer';
import { Button, inputClass } from './ui';

interface Source {
  number: number;
  document: string;
  page: number | null;
  snippet: string;
}

interface Turn {
  question: string;
  answer: string;
  sources: Source[];
  status: 'streaming' | 'done' | 'error' | 'stopped';
  answerable?: boolean;
  uncited?: boolean;
  error?: string;
}

/** The same chat the widget offers, for owners to test their documents. */
export function ChatPanel({
  projectId,
  welcome,
  suggestions,
}: {
  projectId: string;
  welcome: string;
  suggestions: string[];
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const conversationId = useRef<string | undefined>(undefined);
  const abort = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const busy = turns.at(-1)?.status === 'streaming';

  // Scroll to the newest text whenever the conversation changes. Only the chat box scrolls:
  // scrollIntoView would also move the page while an answer streams.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `turns` is the trigger, not a value used inside
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [turns]);

  const update = (fn: (t: Turn) => Turn) => setTurns((all) => [...all.slice(0, -1), fn(all.at(-1) as Turn)]);

  async function ask(question: string) {
    if (!question.trim() || busy) return;
    setInput('');
    setTurns((all) => [...all, { question, answer: '', sources: [], status: 'streaming' }]);
    const ac = new AbortController();
    abort.current = ac;
    try {
      const res = await fetch(`/v1/projects/${projectId}/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question, conversationId: conversationId.current }),
        signal: ac.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error?.message ?? 'The assistant could not answer.');
      }
      for await (const msg of readSse(res.body, ac.signal)) {
        const data = JSON.parse(msg.data);
        if (msg.event === 'start') conversationId.current = data.conversationId;
        else if (msg.event === 'delta') update((t) => ({ ...t, answer: t.answer + data.text }));
        else if (msg.event === 'sources') update((t) => ({ ...t, sources: data.sources }));
        else if (msg.event === 'done')
          update((t) => ({
            ...t,
            status: 'done',
            answerable: data.answerable,
            uncited: data.uncited === true,
          }));
        else if (msg.event === 'error') update((t) => ({ ...t, status: 'error', error: data.message }));
      }
      // The stream closed without "done" or "error" (for example a dropped connection).
      update((t) =>
        t.status === 'streaming' ? { ...t, status: 'error', error: 'The answer was interrupted.' } : t,
      );
    } catch (err) {
      if (ac.signal.aborted) update((t) => ({ ...t, status: 'stopped' }));
      else update((t) => ({ ...t, status: 'error', error: (err as Error).message }));
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void ask(input);
  }

  return (
    <div className="flex h-[min(70vh,720px)] flex-col rounded-xl border border-slate-200 bg-white shadow-sm">
      <div ref={logRef} className="flex-1 space-y-5 overflow-y-auto p-4" aria-live="polite">
        <div className="max-w-[85%] rounded-2xl rounded-tl-sm bg-slate-100 px-4 py-2 text-sm text-slate-800">
          {welcome}
        </div>
        {turns.length === 0 && suggestions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <Button key={s} variant="secondary" onClick={() => void ask(s)}>
                {s}
              </Button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className="space-y-2">
            <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-indigo-600 px-4 py-2 text-sm text-white">
              {t.question}
            </div>
            <div
              className="max-w-[85%] space-y-2 rounded-2xl rounded-tl-sm bg-slate-100 px-4 py-2 text-sm text-slate-800"
              data-testid="answer"
            >
              {t.answer ? (
                <AnswerText text={t.answer} />
              ) : t.status === 'streaming' ? (
                <span className="animate-pulse">Thinking…</span>
              ) : null}
              {t.status === 'error' && (
                <p className="text-red-700">
                  {t.error}{' '}
                  <button type="button" className="underline" onClick={() => void ask(t.question)}>
                    Retry
                  </button>
                </p>
              )}
              {t.status === 'stopped' && <p className="text-xs text-slate-500">Stopped.</p>}
              {t.answerable === false && (
                <p className="text-xs text-amber-700">
                  Not found in your documents. This question will appear under Unanswered.
                </p>
              )}
              {t.uncited && (
                <p className="text-xs text-amber-700" data-testid="uncited">
                  No source was cited for this answer.
                </p>
              )}
              {t.sources.length > 0 && (
                <ul className="space-y-1 border-t border-slate-200 pt-2 text-xs" data-testid="sources">
                  {t.sources.map((s) => (
                    <li key={s.number}>
                      <span className="font-semibold">[{s.number}]</span> {s.document}
                      {s.page ? `, page ${s.page}` : ''} <span className="text-slate-500">— {s.snippet}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ))}
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t border-slate-200 p-3">
        <label htmlFor="chat-input" className="sr-only">
          Your question
        </label>
        <input
          id="chat-input"
          className={inputClass}
          value={input}
          maxLength={2000}
          placeholder="Ask a question about your documents"
          onChange={(e) => setInput(e.target.value)}
          disabled={busy}
        />
        {busy ? (
          <Button variant="secondary" onClick={() => abort.current?.abort()}>
            Stop
          </Button>
        ) : (
          <Button type="submit" disabled={!input.trim()}>
            Send
          </Button>
        )}
      </form>
    </div>
  );
}
