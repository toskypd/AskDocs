'use client';

import { useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useEffect, useState } from 'react';
import { Button, Card, ErrorBox, Field, inputClass, Spinner } from '@/components/ui';
import { authClient } from '@/lib/auth';

interface Methods {
  google: boolean;
  email: boolean;
  productName: string;
}

function LoginForm() {
  const next = safeNext(useSearchParams().get('next'));
  const [methods, setMethods] = useState<Methods | null>(null);
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/v1/auth-methods')
      .then((r) => r.json())
      .then(setMethods)
      .catch(() => setError('Cannot reach the server.'));
  }, []);

  async function submitEmail(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result =
      mode === 'sign-in'
        ? await authClient.signIn.email({ email, password })
        : await authClient.signUp.email({ email, password, name: email.split('@')[0] ?? 'Owner' });
    setBusy(false);
    if (result.error) setError(result.error.message ?? 'Sign-in failed.');
    else window.location.href = next;
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4">
      <h1 className="mb-6 text-center text-2xl font-semibold">{methods?.productName ?? 'DocChat'}</h1>
      <Card className="space-y-4">
        {!methods && !error && <Spinner />}
        {error && <ErrorBox message={error} />}
        {methods?.google && (
          <Button
            className="w-full"
            onClick={() => authClient.signIn.social({ provider: 'google', callbackURL: next })}
          >
            Continue with Google
          </Button>
        )}
        {methods?.email && (
          <form onSubmit={submitEmail} className="space-y-3">
            <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">
              Email sign-in is on because no Google keys are set. It is for local use and is always off in
              production.
            </p>
            <Field label="Email" htmlFor="email">
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                className={inputClass}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field
              label="Password"
              htmlFor="password"
              hint={mode === 'sign-up' ? 'At least 10 characters.' : undefined}
            >
              <input
                id="password"
                type="password"
                required
                minLength={10}
                autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Button type="submit" className="w-full" disabled={busy}>
              {mode === 'sign-in' ? 'Sign in' : 'Create account'}
            </Button>
            <button
              type="button"
              className="w-full text-center text-sm text-indigo-700 underline"
              onClick={() => setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in')}
            >
              {mode === 'sign-in' ? 'New here? Create an account' : 'Have an account? Sign in'}
            </button>
          </form>
        )}
        {methods && !methods.google && !methods.email && (
          <ErrorBox message="No sign-in method is configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET." />
        )}
      </Card>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <LoginForm />
    </Suspense>
  );
}

/** Only paths on this site: "//evil.example" or "javascript:..." would send people elsewhere after sign-in. */
function safeNext(value: string | null): string {
  return value && /^\/(?![/\\])/.test(value) ? value : '/projects';
}
