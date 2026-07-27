/** Safe post-login path from a `?next=` query param (must start with `/`, no protocol). */
export function sanitizeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return null;
  return next;
}

/** Where InsForge OAuth should send the browser after Google sign-in. */
export function buildOAuthReturnUrl(next?: string | null): string {
  const origin =
    typeof window !== 'undefined'
      ? window.location.origin
      : (process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ?? 'http://localhost:3000');

  const safeNext = sanitizeNextPath(next);
  const params = new URLSearchParams();
  if (safeNext) params.set('next', safeNext);

  const query = params.toString();
  return `${origin}/login${query ? `?${query}` : ''}`;
}
