'use client';

import { Suspense, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthShell, LoginForm, useAuth } from '@/components';
import { GOOGLE_AUTH_ENABLED } from '@/lib/auth/config';
import { sanitizeNextPath } from '@/lib/auth/redirect';
import GoogleButton from '@/components/GoogleButton';

function LoginPageContent() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const searchParams = useSearchParams();
  const next = searchParams.get('next');
  const safeNext = sanitizeNextPath(next);
  const resetSuccess = searchParams.get('reset') === 'success';

  useEffect(() => {
    if (loading || !user) return;
    router.replace(safeNext ?? '/');
  }, [loading, router, safeNext, user]);

  return (
    <AuthShell
      title="Log in"
      subtitle="Sign in with Google or your email and password."
      footer={
        <>
          Don&apos;t have an account?{' '}
          <Link href="/sign-up" className="font-semibold text-primary-600 hover:underline">
            Create account
          </Link>
        </>
      }
    >
      {GOOGLE_AUTH_ENABLED && (
        <>
          <GoogleButton label="Continue with Google" next={safeNext} />
          <div className="my-5 flex items-center gap-3">
            <span className="h-px flex-1 bg-neutral-100" />
            <span className="text-xs text-neutral-500">or</span>
            <span className="h-px flex-1 bg-neutral-100" />
          </div>
        </>
      )}

      <LoginForm next={next} showResetSuccess={resetSuccess} />
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <AuthShell title="Log in" subtitle="Sign in with your email and password." footer={null}>
          <div className="h-64 animate-pulse rounded-base bg-neutral-100" />
        </AuthShell>
      }
    >
      <LoginPageContent />
    </Suspense>
  );
}
