/**
 * Shared knowledge of what value a `{% schema %}` setting type may hold in a
 * JSON template.
 *
 * Two callers need this and must not drift apart:
 *   - `lib/compose/fill.ts` (`coerceSetting`) — the WRITER, which converts model
 *     output into a valid value.
 *   - `lib/compose/validate-index.ts` — the READER, which checks an already-built
 *     `templates/index.json`.
 *
 * Isomorphic: no `server-only`, no Node built-ins.
 */

import type { SettingDef } from './types';

/** Setting types whose template value is a JSON boolean. */
const BOOLEAN_TYPES = new Set(['checkbox']);

/** Setting types whose template value is a JSON number. */
const NUMBER_TYPES = new Set(['range']);

/** Setting types whose template value is a string chosen from `options`. */
export const OPTION_TYPES = new Set(['select', 'radio']);

/**
 * Setting types whose value is a Shopify resource reference — `shopify://…` or
 * an empty string when the merchant has not picked one yet.
 */
export const FILE_REF_TYPES = new Set(['image_picker', 'video']);

/**
 * A resource reference Shopify accepts in a JSON template. Generated ImageKit
 * delivery URLs are NOT valid here — see `IMAGE_PICKER_LIMITATION` in
 * `lib/compose/template.ts`.
 */
export function isShopifyFileRef(value: unknown): boolean {
  return typeof value === 'string' && (value === '' || value.startsWith('shopify://'));
}

/**
 * Structural type check: does `value` have a shape this setting type can hold?
 *
 * Deliberately conservative — unknown setting types pass. The base theme mixes
 * Horizon core types with ~150 custom sections' own, and a false positive here
 * would block an export that Shopify accepts. Value-level rules (`options`
 * membership, `min`/`max`, file refs) are checked separately by the validator so
 * each can carry its own message.
 */
export function settingTypeMatches(def: SettingDef, value: unknown): boolean {
  if (BOOLEAN_TYPES.has(def.type)) return typeof value === 'boolean';

  if (NUMBER_TYPES.has(def.type)) return typeof value === 'number' && Number.isFinite(value);

  // `number` settings are legitimately blank when the merchant clears them.
  if (def.type === 'number') {
    return (typeof value === 'number' && Number.isFinite(value)) || value === '';
  }

  // `*_list` settings hold either a comma-joined handle string or an array.
  if (def.type.endsWith('_list')) return typeof value === 'string' || Array.isArray(value);

  // Everything else Shopify stores as a string: text, richtext, url, color,
  // color_scheme, font_picker, product/collection/page/blog pickers, and the
  // custom sections' own types.
  return typeof value === 'string';
}
