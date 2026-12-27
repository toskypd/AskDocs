'use client';

import { useState } from 'react';
import { AnswerText } from '@/components/answer';
import { Button, Empty, ErrorBox, Spinner } from '@/components/ui';
import { useData } from '@/lib/use-data';
import { useProject } from '../project-context';

interface Conversation {
  id: string;
  source: string;
  lastMessageAt: string;
  messages: {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    status: string;
    answerable: boolean | null;
    feedback: { rating: 'up' | 'down'; comment: string | null } | null;
    sources: { number: number; document: string; page: number | null }[];
  }[];
}

export default function ConversationsPage() {
  const { project } = useProject();
  const [unanswered, setUnanswered] = useState(false);
  const { data, error, loading, reload } = useData<{ conversations: Conversation[] }>(
    `/v1/projects/${project.id}/conversations?limit=50${unanswered ? '&unanswered=true' : ''}`,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
            checked={unanswered}
            onChange={(e) => setUnanswered(e.target.checked)}
          />
          Unanswered questions only
        </label>
        <p className="text-xs text-slate-500">Unanswered questions show which documents are missing.</p>
      </div>
      {loading && <Spinner label="Loading conversations" />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.conversations.length === 0 && (
        <Empty title={unanswered ? 'No unanswered questions' : 'No conversations yet'}>
          {unanswered
            ? 'Every question so far was answered from your documents.'
            : 'Questions from the widget, the SDK and Test chat appear here.'}
        </Empty>
      )}
      <ul className="space-y-4">
        {data?.conversations.map((c) => (
          <li key={c.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="mb-3 text-xs text-slate-500">
              {new Date(c.lastMessageAt).toLocaleString()} · {c.source}
            </p>
            <div className="space-y-3 text-sm">
              {c.messages.map((m) =>
                m.role === 'user' ? (
                  <p key={m.id} className="font-medium">
                    Q: {m.content}
                  </p>
                ) : (
                  <div
                    key={m.id}
                    className={`rounded-lg p-3 ${m.answerable === false ? 'bg-amber-50' : 'bg-slate-50'}`}
                  >
                    {m.answerable === false && (
                      <p className="mb-1 text-xs font-semibold text-amber-800">Not found in documents</p>
                    )}
                    {m.status !== 'complete' && (
                      <p className="mb-1 text-xs font-semibold text-red-700">{m.status}</p>
                    )}
                    <AnswerText text={m.content} />
                    {m.sources.length > 0 && (
                      <p className="mt-2 text-xs text-slate-500">
                        Sources:{' '}
                        {m.sources
                          .map((s) => `[${s.number}] ${s.document}${s.page ? ` p.${s.page}` : ''}`)
                          .join(' · ')}
                      </p>
                    )}
                    {m.feedback && (
                      <p className="mt-1 text-xs">
                        Feedback: {m.feedback.rating === 'up' ? '👍' : '👎'} {m.feedback.comment}
                      </p>
                    )}
                  </div>
                ),
              )}
            </div>
          </li>
        ))}
      </ul>
      {data && data.conversations.length >= 50 && (
        <Button variant="secondary" onClick={reload}>
          Refresh
        </Button>
      )}
    </div>
  );
}
