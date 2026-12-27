'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** Loads JSON from the API with loading and error state. `refreshMs` polls while `shouldPoll` says so. */
export function useData<T>(
  path: string | null,
  opts: { refreshMs?: number; shouldPoll?: (data: T) => boolean } = {},
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api<T>(path));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const { refreshMs, shouldPoll } = optsRef.current;
    if (!refreshMs || !data || !shouldPoll?.(data)) return;
    const t = setTimeout(() => void load(), refreshMs);
    return () => clearTimeout(t);
  }, [data, load]);

  return { data, error, loading, reload: load, setData };
}
