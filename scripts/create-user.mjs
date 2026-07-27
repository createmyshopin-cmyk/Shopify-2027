/**
 * One-off script to create an InsForge auth user via the public sign-up API.
 * Usage: node scripts/create-user.mjs
 */
import { createClient } from '@insforge/sdk';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadEnvLocal() {
  const path = resolve(process.cwd(), '.env.local');
  const raw = readFileSync(path, 'utf8');
  const env = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return env;
}

const env = loadEnvLocal();
const baseUrl = env.NEXT_PUBLIC_INSFORGE_URL || env.INSFORGE_URL;
const anonKey = env.NEXT_PUBLIC_INSFORGE_ANON_KEY;

const email = process.argv[2] ?? 'Admin@123.com';
const password = process.argv[3] ?? '@123.com';
const name = process.argv[4] ?? 'Admin';

if (!baseUrl || !anonKey) {
  console.error('Missing NEXT_PUBLIC_INSFORGE_URL or NEXT_PUBLIC_INSFORGE_ANON_KEY in .env.local');
  process.exit(1);
}

const client = createClient({ baseUrl, anonKey, timeout: 120000 });

const { data, error } = await client.auth.signUp({
  email,
  password,
  name,
  redirectTo: `${env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/login`,
});

if (error) {
  console.error('Sign up failed:', error.message ?? error);
  process.exit(1);
}

console.log(JSON.stringify({ ok: true, email, userId: data?.user?.id ?? null, requireEmailVerification: data?.requireEmailVerification ?? false }, null, 2));
