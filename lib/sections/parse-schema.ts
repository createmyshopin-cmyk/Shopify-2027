/**
 * Extract and flatten the `{% schema %}` block from a Horizon Pro section file.
 *
 * The composer never invents settings — it validates generated content against
 * the manifest this module produces, so a hallucinated setting id can't reach
 * the exported theme.
 */

import type {
  BlockDef,
  ImageSlot,
  PresetDef,
  SectionManifest,
  SettingDef,
} from './types';

const SCHEMA_OPEN = /\{%-?\s*schema\s*-?%\}/;
const SCHEMA_CLOSE = /\{%-?\s*endschema\s*-?%\}/;

/** Setting types that carry no `id` and so can't hold generated content. */
const PRESENTATIONAL_TYPES = new Set(['header', 'paragraph']);

/**
 * Pull the raw JSON text out of a `.liquid` file. Returns null when the file
 * has no schema block (snippets, or sections that opt out).
 */
export function extractSchemaJson(liquid: string): string | null {
  const open = liquid.match(SCHEMA_OPEN);
  if (!open || open.index === undefined) return null;

  const afterOpen = open.index + open[0].length;
  const rest = liquid.slice(afterOpen);
  const close = rest.match(SCHEMA_CLOSE);
  if (!close || close.index === undefined) return null;

  return rest.slice(0, close.index).trim();
}

/**
 * Shopify's schema parser tolerates trailing commas; `JSON.parse` does not, and
 * several base-theme sections use them. Strip commas that sit directly before a
 * closing brace/bracket. Safe because schema JSON has no string literals that
 * could contain such a sequence outside of markup we don't rely on.
 */
function stripTrailingCommas(json: string): string {
  return json.replace(/,(\s*[}\]])/g, '$1');
}

type LocaleTree = Record<string, unknown>;

/**
 * Resolve Shopify's `"t:names.hero"` translation keys against
 * `locales/en.default.schema.json`. Unresolvable keys fall back to the last
 * path segment humanised, so the corpus never contains a raw `t:` token.
 */
export function resolveTranslation(value: string, locale: LocaleTree): string {
  if (!value.startsWith('t:')) return value;

  const path = value.slice(2).split('.');
  let node: unknown = locale;
  for (const key of path) {
    if (typeof node !== 'object' || node === null) {
      node = undefined;
      break;
    }
    node = (node as Record<string, unknown>)[key];
  }

  if (typeof node === 'string') return node;

  const leaf = path[path.length - 1] ?? value;
  return leaf.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function translate(value: unknown, locale: LocaleTree): string | undefined {
  if (typeof value !== 'string') return undefined;
  return resolveTranslation(value, locale);
}

/** Read "Recommended: 1200 × 1600px" out of an image setting's `info` text. */
function parseRecommendedSize(info: unknown): { width?: number; height?: number } {
  if (typeof info !== 'string') return {};
  // Handles "1200 × 1600px", "1200x1600", "1200 x 1600 px".
  const match = info.match(/(\d{2,5})\s*[×x]\s*(\d{2,5})/i);
  if (!match) return {};
  return { width: Number(match[1]), height: Number(match[2]) };
}

function parseSettings(raw: unknown, locale: LocaleTree): SettingDef[] {
  if (!Array.isArray(raw)) return [];

  const settings: SettingDef[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const item = entry as Record<string, unknown>;

    const type = typeof item.type === 'string' ? item.type : null;
    const id = typeof item.id === 'string' ? item.id : null;
    // Headers and paragraphs are Theme Editor decoration — no id, no value.
    if (!type || !id || PRESENTATIONAL_TYPES.has(type)) continue;

    const def: SettingDef = { id, type };

    const label = translate(item.label, locale);
    if (label) def.label = label;
    const info = translate(item.info, locale);
    if (info) def.info = info;
    if (item.default !== undefined) def.default = item.default;
    if (typeof item.visible_if === 'string') def.visibleIf = item.visible_if;
    if (typeof item.min === 'number') def.min = item.min;
    if (typeof item.max === 'number') def.max = item.max;

    if (Array.isArray(item.options)) {
      const values = item.options
        .map((opt) =>
          typeof opt === 'object' && opt !== null
            ? (opt as Record<string, unknown>).value
            : undefined
        )
        .filter((v): v is string => typeof v === 'string');
      if (values.length) def.options = values;
    }

    settings.push(def);
  }
  return settings;
}

function parseBlocks(
  raw: unknown,
  locale: LocaleTree
): { blocks: BlockDef[]; nested: boolean } {
  if (!Array.isArray(raw)) return { blocks: [], nested: false };

  const blocks: BlockDef[] = [];
  let nested = false;

  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const item = entry as Record<string, unknown>;
    const type = typeof item.type === 'string' ? item.type : null;
    if (!type) continue;

    // "@theme" / "@app" mean the section accepts recursively nested theme
    // blocks. Emitting those correctly needs a different algorithm, so we flag
    // the section and let the composer skip it.
    if (type === '@theme' || type === '@app') {
      nested = true;
      continue;
    }

    const block: BlockDef = {
      type,
      settings: parseSettings(item.settings, locale),
    };
    const name = translate(item.name, locale);
    if (name) block.name = name;
    if (typeof item.limit === 'number') block.limit = item.limit;

    blocks.push(block);
  }

  return { blocks, nested };
}

function parsePresets(raw: unknown, locale: LocaleTree): PresetDef[] {
  if (!Array.isArray(raw)) return [];

  const presets: PresetDef[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue;
    const item = entry as Record<string, unknown>;

    const blocks: PresetDef['blocks'] = [];
    if (Array.isArray(item.blocks)) {
      for (const b of item.blocks) {
        if (typeof b !== 'object' || b === null) continue;
        const blockItem = b as Record<string, unknown>;
        if (typeof blockItem.type !== 'string') continue;
        blocks.push({
          type: blockItem.type,
          settings:
            typeof blockItem.settings === 'object' && blockItem.settings !== null
              ? (blockItem.settings as Record<string, unknown>)
              : {},
        });
      }
    }

    presets.push({
      name: translate(item.name, locale) ?? 'Default',
      settings:
        typeof item.settings === 'object' && item.settings !== null
          ? (item.settings as Record<string, unknown>)
          : {},
      blocks,
    });
  }
  return presets;
}

/** Collect every `image_picker` setting, section-level and per-block. */
export function collectImageSlots(manifest: SectionManifest): ImageSlot[] {
  const slots: ImageSlot[] = [];

  const push = (setting: SettingDef, blockType: string | null) => {
    if (setting.type !== 'image_picker') return;
    const size = parseRecommendedSize(setting.info);
    const slot: ImageSlot = {
      id: setting.id,
      blockType,
      label: setting.label ?? setting.id,
    };
    if (size.width) slot.recommendedWidth = size.width;
    if (size.height) slot.recommendedHeight = size.height;
    slots.push(slot);
  };

  for (const setting of manifest.settings) push(setting, null);
  for (const block of manifest.blocks) {
    for (const setting of block.settings) push(setting, block.type);
  }

  return slots;
}

/**
 * Parse one section's schema into the flattened manifest the composer uses.
 * Throws on malformed JSON so the indexer fails loudly rather than silently
 * indexing an empty section.
 */
export function parseSectionSchema(
  liquid: string,
  locale: LocaleTree
): SectionManifest | null {
  const json = extractSchemaJson(liquid);
  if (!json) return null;

  const parsed = JSON.parse(stripTrailingCommas(json)) as Record<string, unknown>;
  const { blocks, nested } = parseBlocks(parsed.blocks, locale);

  return {
    name: translate(parsed.name, locale) ?? 'Untitled section',
    settings: parseSettings(parsed.settings, locale),
    blocks,
    presets: parsePresets(parsed.presets, locale),
    maxBlocks: typeof parsed.max_blocks === 'number' ? parsed.max_blocks : undefined,
    nestedBlocks: nested,
  };
}
