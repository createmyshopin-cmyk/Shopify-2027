'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AuthShell, Input, Button } from '@/components';
import { insforge } from '@/lib/insforge';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);

    const { error: resetError } = await insforge.auth.sendResetPasswordEmail({
      email: email.trim(),
      redirectTo: `${window.location.origin}/reset-password`,
    });

    if (resetError) {
      setError(resetError.message ?? 'Unable to send reset instructions.');
      setLoading(false);
      return;
    }

    setNotice(
      `If an account exists for ${email.trim()}, we sent password reset instructions.`
    );
    setLoading(false);
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your email and we will send instructions to choose a new password."
      footer={
        <>
          Remember your password?{' '}
          <Link href="/login" className="font-semibold text-primary-600 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        {notice && (
          <p className="rounded-base bg-primary-100 px-3 py-2 text-sm text-primary-600">
            {notice}
          </p>
        )}

        {error && (
          <p className="rounded-base bg-[#fef2f2] px-3 py-2 text-sm text-error">{error}</p>
        )}

        <Button type="submit" size="lg" disabled={loading} className="w-full">
          {loading ? 'Sending…' : 'Send reset instructions'}
        </Button>

        <p className="text-center text-sm text-neutral-500">
          Have a code already?{' '}
          <Link href="/reset-password" className="font-medium text-primary-600 hover:underline">
            Enter it here
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
