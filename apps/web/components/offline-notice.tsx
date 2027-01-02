'use client';

import { useEffect, useState } from 'react';

/**
 * Shown on every page when the server runs without AI models (AI_PROVIDER=fake): the "answers" are passages
 * quoted from the documents, so nobody mistakes them for the real answer quality.
 */
export function OfflineNotice() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    fetch('/v1/auth-methods')
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { offline?: boolean } | null) => setOffline(m?.offline === true))
      .catch(() => undefined);
  }, []);
  if (!offline) return null;
  return (
    <p
      role="note"
      data-testid="offline-notice"
      className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm text-amber-900"
    >
      <strong>Offline mode:</strong> answers are passages quoted from your documents, not written by an AI, so
      they do not show the real answer quality. For real answers, add an OpenRouter key:{' '}
      <a className="underline" href="https://github.com/toskypd/AskDocs#using-real-models">
        how to use real models
      </a>
      .
    </p>
  );
}
