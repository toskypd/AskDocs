'use client';

import { type DragEvent, useRef, useState } from 'react';
import { Button, Empty, ErrorBox, Spinner, StatusBadge } from '@/components/ui';
import { api, type DocumentRow } from '@/lib/api';
import { useData } from '@/lib/use-data';
import { useProject } from './project-context';

const ACCEPT = '.pdf,.docx,.pptx,.html,.htm,.md,.markdown,.txt,.png,.jpg,.jpeg';
const STEPS = ['queued', 'parsing', 'chunking', 'embedding', 'indexing', 'ready'];

function size(bytes: number) {
  return bytes > 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function DocumentsPage() {
  const { project } = useProject();
  const { data, error, loading, reload } = useData<{ documents: DocumentRow[] }>(
    `/v1/projects/${project.id}/documents`,
    {
      refreshMs: 2000,
      // Poll only while something is processing.
      shouldPoll: (d) => d.documents.some((x) => x.processing),
    },
  );
  const [uploads, setUploads] = useState<{ name: string; error?: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function upload(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      setUploads((u) => [...u, { name: file.name }]);
      const form = new FormData();
      form.append('file', file);
      try {
        await api(`/v1/projects/${project.id}/documents`, { method: 'POST', body: form });
        setUploads((u) => u.filter((x) => x.name !== file.name));
      } catch (err) {
        setUploads((u) => u.map((x) => (x.name === file.name ? { ...x, error: (err as Error).message } : x)));
      }
      await reload();
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    void upload(e.dataTransfer.files);
  }

  async function remove(doc: DocumentRow) {
    if (!window.confirm(`Delete ${doc.filename}? The assistant will stop using it.`)) return;
    await api(`/v1/projects/${project.id}/documents/${doc.id}`, { method: 'DELETE' });
    await reload();
  }

  async function retry(doc: DocumentRow) {
    await api(`/v1/projects/${project.id}/documents/${doc.id}/retry`, { method: 'POST' });
    await reload();
  }

  return (
    <div className="space-y-6">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: drop target only; the "Choose files" button is the keyboard way to upload */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`rounded-xl border-2 border-dashed p-8 text-center transition ${dragging ? 'border-indigo-500 bg-indigo-50' : 'border-slate-300 bg-white'}`}
      >
        <p className="font-medium">Drop files here</p>
        <p className="mt-1 text-sm text-slate-500">
          PDF, Word, PowerPoint, HTML, Markdown, text, PNG or JPG — up to 50 MB each. Uploading a file with an
          existing name replaces it.
        </p>
        <Button className="mt-4" onClick={() => fileInput.current?.click()}>
          Choose files
        </Button>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={ACCEPT}
          className="sr-only"
          aria-label="Upload documents"
          data-testid="file-input"
          onChange={(e) => e.target.files && void upload(e.target.files)}
        />
      </div>
      {uploads.map((u) => (
        <div key={u.name}>
          {u.error ? (
            <ErrorBox message={`${u.name}: ${u.error}`} />
          ) : (
            <Spinner label={`Uploading ${u.name}`} />
          )}
        </div>
      ))}
      {loading && <Spinner label="Loading documents" />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.documents.length === 0 && (
        <Empty title="No documents yet">Upload your first file to start building the assistant.</Empty>
      )}
      {data && data.documents.length > 0 && (
        <ul
          className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white"
          data-testid="documents"
        >
          {data.documents.map((d) => (
            <li
              key={d.id}
              className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
              data-testid={`doc-${d.filename}`}
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{d.filename}</p>
                <p className="text-xs text-slate-500">
                  {size(d.sizeBytes)}
                  {d.pageCount ? ` · ${d.pageCount} pages` : ''}
                  {d.chunkCount ? ` · ${d.chunkCount} chunks` : ''}
                  {d.latestVersion > 1 ? ` · version ${d.latestVersion}` : ''}
                </p>
                {d.processing && (
                  <p className="mt-1 text-xs text-slate-500">
                    Step {Math.max(1, STEPS.indexOf(d.status) + 1)} of {STEPS.length - 1}
                    {d.activeVersion ? ' · the previous version keeps answering meanwhile' : ''}
                  </p>
                )}
                {d.status === 'failed' && <p className="mt-1 text-sm text-red-700">{d.errorMessage}</p>}
              </div>
              <div className="flex items-center gap-2">
                <span data-testid="status">
                  <StatusBadge status={d.status} />
                </span>
                {d.status === 'failed' && (
                  <Button variant="secondary" onClick={() => void retry(d)}>
                    Retry
                  </Button>
                )}
                <Button variant="ghost" aria-label={`Delete ${d.filename}`} onClick={() => void remove(d)}>
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
