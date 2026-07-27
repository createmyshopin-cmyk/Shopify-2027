import 'server-only';

/**
 * Build an uploadable Shopify theme from a composed home page.
 *
 * Deliberately NOT `lib/shopify/theme-files.ts`. That module synthesizes a theme
 * from scratch out of TypeScript template strings; a composition instead ships
 * the real Horizon Pro theme and replaces only `templates/index.json`. The
 * matched sections depend on the base theme's own `snippets/`, `assets/base.css`
 * color schemes, and `--spacing-scale` variables, so shipping them without the
 * theme around them would produce unstyled sections.
 *
 * Server-only because reading 608 files off disk is filesystem work.
 */

import { readBaseThemeFiles } from '@/lib/sections/base-theme';
import { BASE_THEME_VERSION } from '@/lib/sections/config';
import type { ThemeBuild, ThemeFile } from '@/lib/shopify/types';

export interface BuildComposedThemeInput {
  /** Used as the theme name shown in Shopify's admin. */
  brandName: string;
  /** The generated `templates/index.json` body. */
  templateJson: string;
}

/** Paths this builder replaces in the base theme. */
const INDEX_TEMPLATE = 'templates/index.json';
const SETTINGS_SCHEMA = 'config/settings_schema.json';

/**
 * Rebrand the `theme_info` entry so the uploaded theme is identifiable in the
 * store's theme list. Everything else in the schema — notably the
 * `color_scheme_group` every section's `color_scheme` setting resolves against —
 * is left exactly as the base theme ships it.
 */
function rebrandSettingsSchema(contents: string, brandName: string): string {
  const parsed = JSON.parse(contents) as Record<string, unknown>[];
  return JSON.stringify(
    parsed.map((entry) =>
      entry.name === 'theme_info'
        ? { ...entry, theme_name: `${brandName} (Horizon Pro ${BASE_THEME_VERSION})` }
        : entry
    ),
    null,
    2
  );
}

/**
 * The whole base theme with the composed home page written over
 * `templates/index.json`. Every other template, section, snippet, and asset
 * ships untouched so the theme uploads and renders as Shopify published it.
 */
export async function buildComposedTheme(
  input: BuildComposedThemeInput,
  cwd: string = process.cwd()
): Promise<ThemeBuild> {
  const base = await readBaseThemeFiles(cwd);
  if (base.length === 0) {
    throw new Error('The base theme directory is empty or missing.');
  }

  const files: ThemeFile[] = base.map((file) => {
    if (file.path === INDEX_TEMPLATE) {
      return { path: file.path, contents: input.templateJson };
    }
    if (file.path === SETTINGS_SCHEMA && typeof file.contents === 'string') {
      return {
        path: file.path,
        contents: rebrandSettingsSchema(file.contents, input.brandName),
      };
    }
    return file;
  });

  // Composed sections start with placeholder images (Shopify `image_picker`
  // settings need store-hosted files), so no remote image URLs are shipped.
  return { files, imageUrls: [] };
}
