'use client';

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { Button, Card, Empty, ErrorBox, inputClass, Spinner } from '@/components/ui';
import { api, type Project } from '@/lib/api';
import { authClient } from '@/lib/auth';
import { useData } from '@/lib/use-data';

export default function ProjectsPage() {
  const { data, error, loading, reload } = useData<{ projects: Project[] }>('/v1/projects');
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    setCreateError(null);
    try {
      const { project } = await api<{ project: Project }>('/v1/projects', { method: 'POST', json: { name } });
      window.location.href = `/projects/${project.id}`;
    } catch (err) {
      setCreateError((err as Error).message);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Projects</h1>
        <Button
          variant="ghost"
          onClick={async () => {
            await authClient.signOut();
            window.location.href = '/login';
          }}
        >
          Sign out
        </Button>
      </header>
      <Card>
        <form onSubmit={create} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="project-name" className="sr-only">
            Project name
          </label>
          <input
            id="project-name"
            className={inputClass}
            placeholder="New project name, e.g. Help centre"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={100}
          />
          <Button type="submit" disabled={!name.trim()}>
            Create project
          </Button>
        </form>
        {createError && (
          <div className="mt-3">
            <ErrorBox message={createError} />
          </div>
        )}
      </Card>
      {loading && <Spinner label="Loading projects" />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.projects.length === 0 && (
        <Empty title="No projects yet">
          Create a project, upload your documents, and you get a chat assistant that answers from them.
        </Empty>
      )}
      <ul className="space-y-3">
        {data?.projects.map((p) => (
          <li key={p.id}>
            <Link
              href={`/projects/${p.id}`}
              className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            >
              <p className="font-medium">{p.name}</p>
              <p className="text-sm text-slate-500">Created {new Date(p.createdAt).toLocaleDateString()}</p>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
