import type { ThemeBuild, ValidationIssue } from './types';

/**
 * Structural validation of a built theme before it is zipped (AGENTS.md §11).
 * Confirms the required folders/files exist, JSON parses, every template's
 * referenced sections resolve to a real section file, and no unsafe ZIP paths
 * sneak in. Returns issues per file; a non-empty list blocks the export.
 */

const REQUIRED_FILES = [
  'layout/theme.liquid',
  'config/settings_schema.json',
  'config/settings_data.json',
  'templates/index.json',
  'templates/product.json',
  'templates/collection.json',
  'templates/cart.json',
  'snippets/meta-tags.liquid',
];

/**
 * `templates/customers/` is deliberately absent: it is optional in Online Store
 * 2.0 (stores on new customer accounts never render it), and the vendored
 * Horizon Pro theme ships without it.
 */
const REQUIRED_DIR_PREFIXES = [
  'assets/',
  'config/',
  'layout/',
  'locales/',
  'sections/',
  'snippets/',
  'templates/',
];

function isUnsafePath(path: string): boolean {
  return (
    path.startsWith('/') ||
    path.includes('..') ||
    path.includes('\\') ||
    /^[a-zA-Z]:/.test(path) // drive-letter absolute path
  );
}

interface ColorSchemeGroup {
  type?: string;
  definition?: { id?: string }[];
}

/**
 * Cross-check `config/settings_data.json` against the `color_scheme_group` in
 * `config/settings_schema.json`.
 *
 * Shopify resolves `settings.color_schemes` to `nil` when the two disagree, and
 * `snippets/color-schemes.liquid` iterates that value to emit every `--color-*`
 * custom property. A single stray setting id therefore emits no CSS at all and
 * the storefront renders unstyled, behind the Theme Editor's "color schemes must
 * be defined in settings_data and settings_schema files" banner.
 */
function validateColorSchemes(build: ThemeBuild): ValidationIssue[] {
  const read = (path: string): unknown => {
    const file = build.files.find((f) => f.path === path);
    if (!file || typeof file.contents !== 'string') return null;
    try {
      return JSON.parse(file.contents);
    } catch {
      return null; // Already reported as invalid JSON above.
    }
  };

  const schema = read('config/settings_schema.json');
  const data = read('config/settings_data.json');
  if (!Array.isArray(schema) || !data || typeof data !== 'object') return [];

  const group = schema
    .flatMap((entry) => (entry as { settings?: ColorSchemeGroup[] })?.settings ?? [])
    .find((setting) => setting?.type === 'color_scheme_group');
  if (!group) return [];

  const declared = new Set(
    (group.definition ?? []).map((def) => def.id).filter((id): id is string => Boolean(id))
  );
  const schemes = (data as { current?: { color_schemes?: Record<string, { settings?: object }> } })
    .current?.color_schemes;

  if (!schemes || Object.keys(schemes).length === 0) {
    return [
      {
        file: 'config/settings_data.json',
        message: 'No color schemes defined, but settings_schema.json declares a color_scheme_group.',
      },
    ];
  }

  const issues: ValidationIssue[] = [];
  for (const [name, scheme] of Object.entries(schemes)) {
    const ids = Object.keys(scheme?.settings ?? {});
    const extra = ids.filter((id) => !declared.has(id));
    const missing = [...declared].filter((id) => !ids.includes(id));
    if (extra.length) {
      issues.push({
        file: 'config/settings_data.json',
        message: `Color scheme "${name}" has settings the schema does not declare: ${extra.join(', ')}.`,
      });
    }
    if (missing.length) {
      issues.push({
        file: 'config/settings_data.json',
        message: `Color scheme "${name}" is missing schema-declared settings: ${missing.join(', ')}.`,
      });
    }
  }
  return issues;
}

export function validateTheme(build: ThemeBuild): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const paths = new Set(build.files.map((f) => f.path));

  // 1. Unsafe / absolute ZIP paths.
  for (const file of build.files) {
    if (isUnsafePath(file.path)) {
      issues.push({ file: file.path, message: 'Unsafe or absolute theme path.' });
    }
  }

  // 2. Required files.
  for (const required of REQUIRED_FILES) {
    if (!paths.has(required)) {
      issues.push({ file: required, message: 'Required theme file is missing.' });
    }
  }

  // 3. Required folders (at least one file under each prefix).
  for (const prefix of REQUIRED_DIR_PREFIXES) {
    const has = build.files.some((f) => f.path.startsWith(prefix));
    if (!has) {
      issues.push({ file: prefix, message: 'Required theme folder is empty or missing.' });
    }
  }

  // 4. JSON files must parse; templates must reference existing sections.
  const sectionTypes = new Set(
    build.files
      .filter((f) => f.path.startsWith('sections/') && f.path.endsWith('.liquid'))
      .map((f) => f.path.slice('sections/'.length, -'.liquid'.length))
  );

  for (const file of build.files) {
    if (!file.path.endsWith('.json') || typeof file.contents !== 'string') continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(file.contents);
    } catch {
      issues.push({ file: file.path, message: 'Invalid JSON.' });
      continue;
    }

    // Template JSON references sections by `type`; each must have a section file.
    if (file.path.startsWith('templates/') && parsed && typeof parsed === 'object') {
      const sections = (parsed as { sections?: Record<string, { type?: string }> }).sections;
      if (sections) {
        for (const [id, def] of Object.entries(sections)) {
          const type = def?.type;
          if (!type || !sectionTypes.has(type)) {
            issues.push({
              file: file.path,
              message: `Template section "${id}" references missing section "${type ?? '(none)'}".`,
            });
          }
        }
      }
    }
  }

  // 5. Color schemes must agree across the two config files.
  issues.push(...validateColorSchemes(build));

  // 6. Every section .liquid must carry a schema block.
  for (const file of build.files) {
    if (
      file.path.startsWith('sections/') &&
      file.path.endsWith('.liquid') &&
      typeof file.contents === 'string' &&
      !/\{%-?\s*schema\s*-?%\}/.test(file.contents)
    ) {
      issues.push({ file: file.path, message: 'Section is missing a {% schema %} block.' });
    }
  }

  return issues;
}
