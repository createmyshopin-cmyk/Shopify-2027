/**
 * Locate the `color_scheme_group` in a theme's `config/settings_schema.json`.
 *
 * Shared by two callers so the group is found one way only:
 *   - `validateColorSchemes` in `lib/shopify/validate.ts` — cross-checks the
 *     declared ids against `config/settings_data.json`.
 *   - `lib/compose/validate-index.ts` — checks that every `color_scheme` value in
 *     a composed `templates/index.json` names a scheme that exists.
 *
 * Why this matters: Shopify resolves `settings.color_schemes` to `nil` when the
 * two config files disagree, and `snippets/color-schemes.liquid` iterates that
 * value to emit every `--color-*` custom property. One stray id therefore emits
 * no colour CSS at all and the whole storefront renders unstyled.
 */

export interface ColorSchemeGroup {
  type?: string;
  /** The per-scheme setting ids the group declares (`primary`, `background`, …). */
  definition?: { id?: string }[];
}

/** The `color_scheme_group` entry, or null when the schema has none. */
export function findColorSchemeGroup(schema: unknown): ColorSchemeGroup | null {
  if (!Array.isArray(schema)) return null;
  const group = schema
    .flatMap((entry) => (entry as { settings?: ColorSchemeGroup[] })?.settings ?? [])
    .find((setting) => setting?.type === 'color_scheme_group');
  return group ?? null;
}

/** The setting ids the `color_scheme_group` declares for every scheme. */
export function declaredSchemeSettingIds(group: ColorSchemeGroup): Set<string> {
  return new Set(
    (group.definition ?? []).map((def) => def.id).filter((id): id is string => Boolean(id))
  );
}

/**
 * The scheme NAMES a theme actually defines (`scheme-1`, …), read from
 * `config/settings_data.json`. These are what a section's `color_scheme` setting
 * may reference.
 */
export function definedSchemeNames(settingsData: unknown): Set<string> {
  const schemes = (
    settingsData as { current?: { color_schemes?: Record<string, unknown> } } | null
  )?.current?.color_schemes;
  if (!schemes || typeof schemes !== 'object') return new Set();
  return new Set(Object.keys(schemes));
}
