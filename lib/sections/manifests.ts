import 'server-only';

/**
 * Load the parsed `{% schema %}` manifests for a specific set of section types.
 *
 * The offline indexer (`scanSections` in `./scan.ts`) parses all 145 eligible
 * sections; a validation request only needs the 8 a composition references, so
 * this reads exactly those files. Same parsing path either way — the locale is
 * read once for the whole batch and handed to `parseSectionSchema`.
 *
 * Server-only: reading `base theme/sections/*.liquid` is filesystem work.
 */

import { readFile } from 'node:fs/promises';

import { baseThemePath, schemaLocalePath } from './config';
import { parseSectionSchema } from './parse-schema';
import type { SectionManifest } from './types';

/**
 * Manifests keyed by section type. A type is ABSENT from the map when its file
 * is missing, has no `{% schema %}`, or has unparseable schema JSON — callers
 * report that as a validation issue rather than a thrown error, so one bad
 * section cannot take down the whole request.
 */
export async function loadSectionManifests(
  types: string[],
  cwd: string = process.cwd()
): Promise<Map<string, SectionManifest>> {
  const manifests = new Map<string, SectionManifest>();
  const unique = [...new Set(types)];
  if (unique.length === 0) return manifests;

  let locale: Record<string, unknown>;
  try {
    locale = JSON.parse(await readFile(schemaLocalePath(cwd), 'utf8')) as Record<string, unknown>;
  } catch {
    // Without the locale, `t:` keys fall back to humanised leaf names. Labels are
    // cosmetic for validation, so this degrades rather than fails.
    locale = {};
  }

  await Promise.all(
    unique.map(async (type) => {
      // The type becomes a path segment; anything but a Shopify handle is
      // rejected before it can escape the sections directory.
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(type)) return;

      let liquid: string;
      try {
        liquid = await readFile(baseThemePath(cwd, 'sections', `${type}.liquid`), 'utf8');
      } catch {
        return;
      }

      try {
        const manifest = parseSectionSchema(liquid, locale);
        if (manifest) manifests.set(type, manifest);
      } catch {
        // Malformed schema JSON — left absent, reported by the caller.
      }
    })
  );

  return manifests;
}

/**
 * The scheme names the base theme defines, for checking `color_scheme` values.
 * Read from `config/settings_data.json`, which is what Shopify resolves against.
 */
export async function loadDefinedColorSchemes(
  cwd: string = process.cwd()
): Promise<Set<string>> {
  const { definedSchemeNames } = await import('@/lib/shopify/color-schemes');
  try {
    const raw = await readFile(baseThemePath(cwd, 'config', 'settings_data.json'), 'utf8');
    return definedSchemeNames(JSON.parse(raw));
  } catch {
    return new Set();
  }
}
