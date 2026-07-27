'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthShell, Input, Button } from '@/components';
import { insforge } from '@/lib/insforge';

const PASSWORD_MIN_LENGTH = 6;

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const linkToken = searchParams.get('token');
  const linkStatus = searchParams.get('insforge_status');
  const linkError = searchParams.get('insforge_error');
  const hasLinkToken = linkStatus === 'ready' && !!linkToken;

  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(
    linkStatus === 'error'
      ? (linkError ?? 'This reset link is invalid or has expired.')
      : null
  );
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (password.length < PASSWORD_MIN_LENGTH) {
      setError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
      return;
    }

    setLoading(true);

    let resetToken = linkToken ?? '';

    if (!resetToken) {
      const trimmedEmail = email.trim();
      const trimmedCode = code.trim();
      if (!trimmedEmail || !trimmedCode) {
        setError('Enter your email and the reset code from your email.');
        setLoading(false);
        return;
      }

      const { data, error: exchangeError } = await insforge.auth.exchangeResetPasswordToken({
        email: trimmedEmail,
        code: trimmedCode,
      });

      if (exchangeError || !data?.token) {
        setError(exchangeError?.message ?? 'Invalid or expired reset code.');
        setLoading(false);
        return;
      }

      resetToken = data.token;
    }

    const { error: resetError } = await insforge.auth.resetPassword({
      newPassword: password,
      otp: resetToken,
    });

    if (resetError) {
      setError(resetError.message ?? 'Unable to reset your password.');
      setLoading(false);
      return;
    }

    router.push('/login?reset=success');
  };

  return (
    <AuthShell
      title="Choose a new password"
      subtitle={
        hasLinkToken
          ? 'Enter a new password for your account.'
          : 'Enter the code from your email, then choose a new password.'
      }
      footer={
        <>
          Back to{' '}
          <Link href="/login" className="font-semibold text-primary-600 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {!hasLinkToken && (
          <>
            <Input
              label="Email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              label="Reset code"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required={!hasLinkToken}
            />
          </>
        )}

        <Input
          label="New password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 6 characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          helperText={`Minimum ${PASSWORD_MIN_LENGTH} characters.`}
          required
        />

        {error && (
          <p className="rounded-base bg-[#fef2f2] px-3 py-2 text-sm text-error">{error}</p>
        )}

        <Button type="submit" size="lg" disabled={loading || linkStatus === 'error'} className="w-full">
          {loading ? 'Updating…' : 'Update password'}
        </Button>

        {!hasLinkToken && (
          <p className="text-center text-sm text-neutral-500">
            Need a code?{' '}
            <Link href="/forgot-password" className="font-medium text-primary-600 hover:underline">
              Request reset instructions
            </Link>
          </p>
        )}
      </form>
    </AuthShell>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <AuthShell title="Choose a new password" subtitle="Loading…" footer={null}>
          <div className="h-48 animate-pulse rounded-base bg-neutral-100" />
        </AuthShell>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
