import 'server-only';

/**
 * Read the vendored Horizon Pro theme off disk as a ZIP-ready file list.
 *
 * A composed home page is just a generated `templates/index.json` pointing at
 * the base theme's own sections, so the export has to ship the whole theme:
 * every section depends on `snippets/`, `assets/base.css`, the `color_scheme_group`
 * in `config/settings_schema.json`, and the `--spacing-scale` variables. Grafting
 * a handful of `.liquid` files into a synthesized theme produces unstyled
 * sections.
 *
 * Filesystem-bound, so this is server-only — the browser-side exporter in
 * `lib/shopify/export.ts` cannot reach these files, which is why composed
 * exports are built in `app/api/compose/export/route.ts` instead.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { baseThemePath } from '@/lib/sections/config';
import type { ThemeFile } from '@/lib/shopify/types';

/**
 * Extensions read as UTF-8 text. Everything else is carried as bytes so binary
 * assets survive the round trip even though the current theme has none.
 */
const TEXT_EXTENSIONS = new Set(['.liquid', '.json', '.js', '.css', '.svg', '.md', '.txt']);

/** Names never shipped inside a theme ZIP. */
const IGNORED = new Set(['.DS_Store', 'Thumbs.db', '.git']);

function isTextFile(path: string): boolean {
  const dot = path.lastIndexOf('.');
  return dot === -1 ? false : TEXT_EXTENSIONS.has(path.slice(dot).toLowerCase());
}

async function walk(dir: string, root: string, out: ThemeFile[]): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (IGNORED.has(entry.name)) continue;
    const absolute = join(dir, entry.name);

    if (entry.isDirectory()) {
      await walk(absolute, root, out);
      continue;
    }
    if (!entry.isFile()) continue;

    // Theme ZIP paths are always forward-slashed, regardless of host platform.
    const path = relative(root, absolute).split(sep).join('/');
    out.push({
      path,
      contents: isTextFile(path)
        ? await readFile(absolute, 'utf8')
        : new Uint8Array(await readFile(absolute)),
    });
  }
}

/**
 * Every file in `base theme/`, keyed by theme-relative path. Sorted so the ZIP
 * byte output is deterministic for the same theme version.
 */
export async function readBaseThemeFiles(cwd: string = process.cwd()): Promise<ThemeFile[]> {
  const root = baseThemePath(cwd);
  const files: ThemeFile[] = [];
  await walk(root, root, files);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return files;
}
