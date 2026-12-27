'use client';

import { type FormEvent, useState } from 'react';
import { Button, Card, ErrorBox, Field, inputClass, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { useData } from '@/lib/use-data';
import { useProject } from '../project-context';

interface Usage {
  questions: number;
  inFlight: number;
  notFoundAnswers: number;
  inputTokens: number;
  outputTokens: number;
  monthlyQuestionLimit: number;
}

export default function SettingsPage() {
  const { project, reload } = useProject();
  const usage = useData<{ usage: Usage }>(`/v1/projects/${project.id}/usage`);
  const [form, setForm] = useState({
    name: project.name,
    assistantName: project.assistantName,
    welcomeMessage: project.welcomeMessage,
    customInstructions: project.customInstructions,
    suggestedQuestions: project.suggestedQuestions.join('\n'),
    monthlyQuestionLimit: String(project.monthlyQuestionLimit),
  });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api(`/v1/projects/${project.id}`, {
        method: 'PATCH',
        json: {
          name: form.name,
          assistantName: form.assistantName,
          welcomeMessage: form.welcomeMessage,
          customInstructions: form.customInstructions,
          suggestedQuestions: form.suggestedQuestions
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          monthlyQuestionLimit: Number(form.monthlyQuestionLimit),
        },
      });
      await reload();
      setMessage('Saved.');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove() {
    await api(`/v1/projects/${project.id}`, { method: 'DELETE' });
    window.location.href = '/projects';
  }

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="mb-3 font-semibold">Usage this month</h2>
        {usage.loading && <Spinner />}
        {usage.error && <ErrorBox message={usage.error} onRetry={usage.reload} />}
        {usage.data && (
          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-slate-500">Questions</dt>
              <dd className="text-lg font-semibold">
                {usage.data.usage.questions} / {usage.data.usage.monthlyQuestionLimit}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Not found</dt>
              <dd className="text-lg font-semibold">{usage.data.usage.notFoundAnswers}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Input tokens</dt>
              <dd className="text-lg font-semibold">{usage.data.usage.inputTokens.toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Output tokens</dt>
              <dd className="text-lg font-semibold">{usage.data.usage.outputTokens.toLocaleString()}</dd>
            </div>
          </dl>
        )}
      </Card>

      <Card>
        <form onSubmit={save} className="space-y-4">
          <h2 className="font-semibold">Assistant</h2>
          <Field label="Project name" htmlFor="name">
            <input
              id="name"
              className={inputClass}
              value={form.name}
              onChange={set('name')}
              required
              maxLength={100}
            />
          </Field>
          <Field label="Assistant name" htmlFor="assistantName">
            <input
              id="assistantName"
              className={inputClass}
              value={form.assistantName}
              onChange={set('assistantName')}
              required
              maxLength={60}
            />
          </Field>
          <Field label="Welcome message" htmlFor="welcome">
            <input
              id="welcome"
              className={inputClass}
              value={form.welcomeMessage}
              onChange={set('welcomeMessage')}
              maxLength={500}
            />
          </Field>
          <Field
            label="Instructions"
            htmlFor="instructions"
            hint="Tone and style only, e.g. 'Be friendly and brief.' They cannot override the answer-only-from-documents rules."
          >
            <textarea
              id="instructions"
              rows={3}
              className={inputClass}
              value={form.customInstructions}
              onChange={set('customInstructions')}
              maxLength={2000}
            />
          </Field>
          <Field
            label="Suggested questions"
            htmlFor="suggested"
            hint="One per line, up to 6. Shown to visitors before they type."
          >
            <textarea
              id="suggested"
              rows={3}
              className={inputClass}
              value={form.suggestedQuestions}
              onChange={set('suggestedQuestions')}
            />
          </Field>
          <Field label="Monthly question limit" htmlFor="limit">
            <input
              id="limit"
              type="number"
              min={0}
              className={inputClass}
              value={form.monthlyQuestionLimit}
              onChange={set('monthlyQuestionLimit')}
            />
          </Field>
          {error && <ErrorBox message={error} />}
          <div className="flex items-center gap-3">
            <Button type="submit">Save</Button>
            {message && <span className="text-sm text-emerald-700">{message}</span>}
          </div>
        </form>
      </Card>

      <Card className="space-y-3 border-red-200">
        <h2 className="font-semibold text-red-800">Delete project</h2>
        <p className="text-sm text-slate-600">
          Deletes all documents, chats, keys and usage for this project. This cannot be undone.
        </p>
        <Field label={`Type "${project.name}" to confirm`} htmlFor="confirm">
          <input
            id="confirm"
            className={inputClass}
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
          />
        </Field>
        <Button variant="danger" disabled={confirmName !== project.name} onClick={() => void remove()}>
          Delete project
        </Button>
      </Card>
    </div>
  );
}
