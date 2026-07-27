'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Input, Button } from '@/components';
import { useAuth } from '@/components/AuthProvider';
import { insforge } from '@/lib/insforge';

interface LoginFormProps {
  /** Post-login redirect path (must start with `/`). */
  next?: string | null;
  showResetSuccess?: boolean;
}

/** Email + password sign-in form used by `/login` and `/sign-in`. */
export default function LoginForm({ next, showResetSuccess = false }: LoginFormProps) {
  const router = useRouter();
  const { refresh } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);

    const { error: signInError } = await insforge.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (signInError) {
      setError(signInError.message ?? 'Unable to sign in. Please try again.');
      setLoading(false);
      return;
    }

    await refresh();
    router.push(next && next.startsWith('/') ? next : '/');
  };

  return (
    <>
      {showResetSuccess && (
        <p className="mb-4 rounded-base bg-primary-100 px-3 py-2 text-sm text-primary-600">
          Password updated. Sign in with your new password.
        </p>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Input
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="login-password" className="text-sm font-medium text-neutral-900">
              Password
            </label>
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-primary-600 hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <Input
            id="login-password"
            type="password"
            name="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        {error && (
          <p className="rounded-base bg-[#fef2f2] px-3 py-2 text-sm text-error">{error}</p>
        )}

        <Button type="submit" size="lg" disabled={loading} className="w-full">
          {loading ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </>
  );
}
