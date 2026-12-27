'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { ErrorBox, Spinner } from '@/components/ui';
import type { Project } from '@/lib/api';
import { useData } from '@/lib/use-data';
import { ProjectContext } from './project-context';

const TABS = [
  ['', 'Documents'],
  ['/chat', 'Test chat'],
  ['/embed', 'Embed'],
  ['/conversations', 'Conversations'],
  ['/settings', 'Settings'],
] as const;

export default function ProjectLayout({ children }: { children: ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const pathname = usePathname();
  const { data, error, loading, reload } = useData<{ project: Project }>(`/v1/projects/${id}`);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Link href="/projects" className="text-sm text-indigo-700 hover:underline">
        ← All projects
      </Link>
      {loading && <Spinner label="Loading project" />}
      {error && (
        <div className="mt-4">
          <ErrorBox message={error} onRetry={reload} />
        </div>
      )}
      {data && (
        <ProjectContext.Provider value={{ project: data.project, reload }}>
          <h1 className="mt-2 text-2xl font-semibold">{data.project.name}</h1>
          <nav
            aria-label="Project sections"
            className="mt-4 flex gap-1 overflow-x-auto border-b border-slate-200"
          >
            {TABS.map(([suffix, label]) => {
              const href = `/projects/${id}${suffix}`;
              const active = pathname === href;
              return (
                <Link
                  key={label}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${active ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
          <div className="mt-6">{children}</div>
        </ProjectContext.Provider>
      )}
    </div>
  );
}
