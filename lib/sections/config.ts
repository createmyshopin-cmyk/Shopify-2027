/**
 * Where the Horizon Pro base theme lives on disk, and which pieces of it the
 * section-matching flow reads.
 *
 * Server/script-side only in practice (the paths are filesystem paths), but the
 * module itself is dependency-free so it can be imported from both the Next.js
 * runtime and the offline indexer script.
 */

import { join } from 'node:path';

/** Root of the vendored Horizon Pro theme, relative to the repo root. */
export const BASE_THEME_DIR = 'base theme';

/** The theme version we index against — stored on every row for cache-busting. */
export const BASE_THEME_VERSION = '2.7.0';

/** Embedding model and dimensionality. Changing either requires a new migration. */
export const EMBEDDING_MODEL =
  process.env.OPENROUTER_EMBEDDING_MODEL?.trim() || 'openai/text-embedding-3-small';
export const EMBEDDING_DIMENSIONS = 1536;

export function baseThemePath(cwd: string, ...segments: string[]): string {
  return join(cwd, BASE_THEME_DIR, ...segments);
}

export function sectionsDir(cwd: string): string {
  return baseThemePath(cwd, 'sections');
}

export function schemaLocalePath(cwd: string): string {
  return baseThemePath(cwd, 'locales', 'en.default.schema.json');
}
