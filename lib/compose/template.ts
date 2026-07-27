/**
 * Emit `templates/index.json` from composed sections.
 *
 * Isomorphic and deterministic — the same composition always produces the same
 * file, so it can be regenerated from a stored composition without re-running
 * the model.
 *
 * Shape: `{ sections: { <id>: { type, settings, blocks?, block_order? } }, order: [...] }`,
 * which is exactly what the base theme's own `templates/index.json` uses.
 */

import type { ComposedSection } from './events';

/**
 * `image_picker` values must be Shopify file references
 * (`shopify://shop_images/...`). Our generated images are ImageKit delivery
 * URLs, which Shopify rejects — so they are deliberately omitted here and the
 * sections fall back to `placeholder_svg_tag` until the merchant picks a real
 * image in the Theme Editor. {@link composedImageNotice} states this in the UI.
 */
export const IMAGE_PICKER_LIMITATION =
  'Generated images are shown in the preview only. Shopify image pickers need ' +
  'files uploaded to your store, so exported sections start with placeholder ' +
  'images you can swap in the Theme Editor.';

interface TemplateSection {
  type: string;
  settings: Record<string, string | number | boolean>;
  blocks?: Record<string, { type: string; settings: Record<string, string | number | boolean> }>;
  block_order?: string[];
}

/**
 * The parts of a composed section that end up in the template. Narrower than
 * {@link ComposedSection} so `/api/compose/export` can rebuild a template from a
 * validated client payload without carrying the preview-only fields.
 */
export interface TemplatableSection {
  instanceId: string;
  sectionType: string;
  settings: Record<string, string | number | boolean>;
  blocks: { id: string; type: string; settings: Record<string, string | number | boolean> }[];
}

/** Build the `templates/index.json` body for a composed home page. */
export function buildCompositionTemplate(sections: TemplatableSection[]): string {
  const map: Record<string, TemplateSection> = {};
  const order: string[] = [];

  for (const section of sections) {
    const entry: TemplateSection = {
      type: section.sectionType,
      settings: { ...section.settings },
    };

    if (section.blocks.length) {
      entry.blocks = {};
      entry.block_order = [];
      for (const block of section.blocks) {
        entry.blocks[block.id] = { type: block.type, settings: { ...block.settings } };
        entry.block_order.push(block.id);
      }
    }

    map[section.instanceId] = entry;
    order.push(section.instanceId);
  }

  return JSON.stringify({ sections: map, order }, null, 2);
}

/**
 * Read a `templates/index.json` body back into sections — the inverse of
 * {@link buildCompositionTemplate}.
 *
 * Needed because a stored composition is persisted as the rendered template, not
 * as the section array, and `/api/compose/export` must validate that path too: a
 * composition saved against an older base-theme version can reference settings
 * the current sections no longer declare.
 *
 * Returns null when the JSON is malformed or not template-shaped, so the caller
 * can report it rather than silently exporting an unvalidated theme.
 */
export function parseCompositionTemplate(json: string): TemplatableSection[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }

  const root = parsed as {
    sections?: Record<string, TemplateSection>;
    order?: unknown;
  } | null;
  if (!root || typeof root !== 'object' || !root.sections || typeof root.sections !== 'object') {
    return null;
  }

  // `order` is authoritative for page sequence; fall back to key order so a
  // hand-edited template missing it still validates.
  const order = Array.isArray(root.order)
    ? root.order.filter((id): id is string => typeof id === 'string')
    : Object.keys(root.sections);

  const sections: TemplatableSection[] = [];
  for (const instanceId of order) {
    const entry = root.sections[instanceId];
    if (!entry || typeof entry !== 'object' || typeof entry.type !== 'string') continue;

    const blockMap = entry.blocks ?? {};
    const blockOrder = Array.isArray(entry.block_order)
      ? entry.block_order.filter((id): id is string => typeof id === 'string')
      : Object.keys(blockMap);

    sections.push({
      instanceId,
      sectionType: entry.type,
      settings: entry.settings ?? {},
      blocks: blockOrder
        .filter((id) => blockMap[id] && typeof blockMap[id].type === 'string')
        .map((id) => ({
          id,
          type: blockMap[id].type,
          settings: blockMap[id].settings ?? {},
        })),
    });
  }

  return sections;
}

/** The base-theme section files a composition depends on, as theme-relative paths. */
export function compositionSectionFiles(sections: ComposedSection[]): string[] {
  return Array.from(new Set(sections.map((s) => `sections/${s.sectionType}.liquid`)));
}

/** True when any composed section renders live products/collections. */
export function composedNeedsShopifyData(sections: ComposedSection[]): boolean {
  return sections.some((section) => section.needsShopifyData);
}

/** The honest caveat to show alongside a composed preview. */
export function composedImageNotice(sections: ComposedSection[]): string | null {
  const count = sections.reduce((total, section) => total + section.images.length, 0);
  return count > 0 ? IMAGE_PICKER_LIMITATION : null;
}
