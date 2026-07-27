/** Email/password auth is always enabled. Google OAuth is off unless explicitly enabled. */
export const GOOGLE_AUTH_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH === 'true';
