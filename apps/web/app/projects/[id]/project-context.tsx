'use client';

import { createContext, useContext } from 'react';
import type { Project } from '@/lib/api';

export const ProjectContext = createContext<{ project: Project; reload: () => Promise<void> } | null>(null);

export function useProject() {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error('useProject outside ProjectContext');
  return ctx;
}
