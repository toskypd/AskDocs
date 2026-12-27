'use client';

import { type FormEvent, useState } from 'react';
import { Button, Card, ErrorBox, Field, inputClass, Spinner } from '@/components/ui';
import { type ApiKeyRow, api } from '@/lib/api';
import { useData } from '@/lib/use-data';
import { useProject } from '../project-context';

export default function EmbedPage() {
  const { project, reload: reloadProject } = useProject();
  const keys = useData<{ keys: ApiKeyRow[] }>(`/v1/projects/${project.id}/keys`);
  const [newKey, setNewKey] = useState<{ kind: string; secret: string } | null>(null);
  const [origins, setOrigins] = useState(project.allowedOrigins.join('\n'));
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const host = typeof window === 'undefined' ? '' : window.location.origin;
  const pk = newKey?.kind === 'publishable' ? newKey.secret : 'pk_live_YOUR_PUBLISHABLE_KEY';
  const snippet = `<script src="${host}/widget.js" data-key="${pk}" async></script>`;

  async function createKey(kind: 'publishable' | 'secret') {
    setError(null);
    try {
      const { key } = await api<{ key: { secret: string; kind: string } }>(
        `/v1/projects/${project.id}/keys`,
        { method: 'POST', json: { kind } },
      );
      setNewKey(key);
      await keys.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function revoke(id: string) {
    if (!window.confirm('Revoke this key? Anything using it stops working immediately.')) return;
    await api(`/v1/projects/${project.id}/keys/${id}`, { method: 'DELETE' });
    await keys.reload();
  }

  async function saveOrigins(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    const list = origins
      .split(/\s+/)
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean);
    try {
      await api(`/v1/projects/${project.id}`, { method: 'PATCH', json: { allowedOrigins: list } });
      await reloadProject();
      setSaved('Saved.');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBox message={error} />}
      <Card className="space-y-3">
        <h2 className="font-semibold">1. Allowed websites</h2>
        <p className="text-sm text-slate-600">
          The widget only works on these websites. Enter one origin per line, like https://www.example.com.
        </p>
        <form onSubmit={saveOrigins} className="space-y-2">
          <label htmlFor="origins" className="sr-only">
            Allowed websites
          </label>
          <textarea
            id="origins"
            rows={3}
            className={inputClass}
            value={origins}
            onChange={(e) => setOrigins(e.target.value)}
            placeholder="https://www.example.com"
          />
          <div className="flex items-center gap-3">
            <Button type="submit">Save websites</Button>
            {saved && <span className="text-sm text-emerald-700">{saved}</span>}
          </div>
        </form>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-semibold">2. Keys</h2>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void createKey('publishable')}>New publishable key (widget)</Button>
          <Button variant="secondary" onClick={() => void createKey('secret')}>
            New secret key (servers)
          </Button>
        </div>
        {newKey && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm" role="status">
            <p className="font-medium text-amber-900">Copy this key now. It will not be shown again.</p>
            <code className="mt-1 block break-all font-mono text-xs" data-testid="new-key">
              {newKey.secret}
            </code>
          </div>
        )}
        {keys.loading && <Spinner label="Loading keys" />}
        {keys.error && <ErrorBox message={keys.error} onRetry={keys.reload} />}
        {keys.data && (
          <ul className="divide-y divide-slate-200 text-sm">
            {keys.data.keys.length === 0 && <li className="py-2 text-slate-500">No keys yet.</li>}
            {keys.data.keys.map((k) => (
              <li key={k.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  <code className="font-mono">{k.prefix}…</code>{' '}
                  <span className="text-slate-500">{k.kind}</span>
                  {k.revokedAt && <span className="ml-2 text-red-700">revoked</span>}
                </span>
                {!k.revokedAt && (
                  <Button variant="ghost" onClick={() => void revoke(k.id)}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="space-y-3">
        <h2 className="font-semibold">3. Embed code</h2>
        <p className="text-sm text-slate-600">
          Paste this before the closing &lt;/body&gt; tag of your website.
        </p>
        <Field label="Embed code" htmlFor="snippet">
          <textarea
            id="snippet"
            readOnly
            rows={2}
            className={`${inputClass} font-mono text-xs`}
            value={snippet}
            data-testid="embed-code"
          />
        </Field>
        <Button onClick={() => void copy()}>{copied ? 'Copied' : 'Copy embed code'}</Button>
      </Card>
    </div>
  );
}
