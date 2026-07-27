import 'server-only';

/**
 * Fill ONE matched section with generated content, validated against that
 * section's real `{% schema %}`.
 *
 * Nothing the model returns is trusted (AGENTS.md §6): every setting id is
 * looked up in the manifest, every value is coerced to the declared type, and
 * unknown keys are dropped. The result is a settings map that is valid for this
 * exact section by construction, so the exported template cannot reference an id
 * the theme doesn't have.
 *
 * The starting point is the section's own PRESET — 162 of 172 base-theme
 * sections ship one with working defaults for layout, colour, and spacing. We
 * clone it and overwrite only the text and toggles, rather than synthesizing a
 * whole configuration the theme was never designed to receive.
 */

import { buildSlotImage } from './images';
import type { ComposedBlock, ComposedImage, ComposedSection, PreviewField, SettingValue } from './events';
import type { PlannedSection } from './plan';
import type { BlockDef, ImageSlot, SectionManifest, SettingDef } from '@/lib/sections/types';
import type { SectionContent, StoreBrief } from '@/lib/ai/schema';
import type { AIProvider } from '@/lib/ai/types';

/**
 * `snippets/spacing-style.liquid` reads these on every section; omitting them
 * collapses the section's vertical rhythm. Emitted from the preset when it has
 * them, and from the schema default otherwise.
 */
const REQUIRED_SPACING_IDS = ['padding-block-start', 'padding-block-end'];

/** Settings whose value is copy the preview should surface. */
const TEXT_TYPES = new Set(['text', 'textarea', 'richtext', 'inline_richtext', 'html']);

/** Fields the preview never shows (layout plumbing, not content). */
const PREVIEW_SKIP = /^(padding|margin|gap|column|row)-|_scheme$|^color/;

function isSettingValue(value: unknown): value is SettingValue {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

/** Strip tags so `richtext` copy can be shown as plain text in the preview. */
function toPlainText(value: SettingValue): string {
  return String(value)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Coerce a model-supplied value to the setting's declared type, or return
 * `undefined` when it cannot be represented. `richtext` is wrapped in `<p>`
 * because Shopify's editor requires block-level HTML there.
 */
function coerceSetting(def: SettingDef, value: unknown): SettingValue | undefined {
  switch (def.type) {
    case 'checkbox': {
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === 'false') return value === 'true';
      return undefined;
    }
    case 'range':
    case 'number': {
      const num = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(num)) return undefined;
      if (typeof def.min === 'number' && num < def.min) return def.min;
      if (typeof def.max === 'number' && num > def.max) return def.max;
      return num;
    }
    case 'select':
    case 'radio': {
      const text = typeof value === 'string' ? value.trim() : '';
      if (!text) return undefined;
      // A value outside the schema's options would break the Theme Editor.
      if (def.options?.length && !def.options.includes(text)) return undefined;
      return text;
    }
    case 'richtext': {
      const text = typeof value === 'string' ? value.trim() : '';
      if (!text) return undefined;
      return text.startsWith('<') ? text : `<p>${text}</p>`;
    }
    case 'text':
    case 'textarea':
    case 'inline_richtext': {
      const text = typeof value === 'string' ? value.trim() : '';
      if (!text) return undefined;
      // The declared type is plain text — unwrap any HTML the model added.
      return /<[a-z][^>]*>/i.test(text) ? toPlainText(text) : text;
    }
    case 'html':
    case 'url':
    case 'liquid': {
      const text = typeof value === 'string' ? value.trim() : '';
      return text || undefined;
    }
    // image_picker is handled separately (prompts, not values); colours, fonts,
    // and product/collection pickers are left to the preset.
    default:
      return undefined;
  }
}

/**
 * Apply generated values over a preset baseline, keeping only ids the schema
 * declares. Returns the merged settings map.
 */
function mergeSettings(
  defs: SettingDef[],
  preset: Record<string, unknown>,
  generated: Record<string, unknown>
): Record<string, SettingValue> {
  const byId = new Map(defs.map((def) => [def.id, def]));
  const out: Record<string, SettingValue> = {};

  // 1. The preset baseline — already valid for this section.
  for (const [id, value] of Object.entries(preset)) {
    if (!byId.has(id)) continue;
    if (isSettingValue(value)) out[id] = value;
  }

  // 2. Schema defaults for the spacing settings a preset may omit.
  for (const id of REQUIRED_SPACING_IDS) {
    if (id in out) continue;
    const def = byId.get(id);
    if (def && isSettingValue(def.default)) out[id] = def.default;
  }

  // 3. The model's copy, type-checked against the schema.
  for (const [id, value] of Object.entries(generated)) {
    const def = byId.get(id);
    if (!def || def.type === 'image_picker') continue;
    const coerced = coerceSetting(def, value);
    if (coerced !== undefined) out[id] = coerced;
  }

  return out;
}

/**
 * Turn on the `show_*`-style checkbox gating any setting we wrote.
 *
 * Many base-theme settings carry `visible_if: {{ section.settings.show_heading }}`
 * and the template renders them behind the same condition — writing a heading
 * without flipping its toggle produces a section that shows nothing.
 */
function enableVisibilityToggles(
  defs: SettingDef[],
  settings: Record<string, SettingValue>
): void {
  const byId = new Map(defs.map((def) => [def.id, def]));

  for (const id of Object.keys(settings)) {
    const def = byId.get(id);
    if (!def?.visibleIf) continue;
    // `{{ section.settings.show_heading }}` → `show_heading`. Compound
    // expressions (comparisons, `and`/`or`) are left alone — the preset's own
    // value is more likely correct than a guess.
    const simple = def.visibleIf.match(/^\{\{\s*section\.settings\.([a-z0-9_]+)\s*\}\}$/i);
    if (!simple) continue;
    const gate = byId.get(simple[1]);
    if (gate?.type === 'checkbox') settings[simple[1]] = true;
  }
}

/** How many blocks of one type the section permits. */
function blockLimit(manifest: SectionManifest, def: BlockDef, total: number): number {
  const perType = def.limit ?? Number.POSITIVE_INFINITY;
  const remaining = (manifest.maxBlocks ?? Number.POSITIVE_INFINITY) - total;
  return Math.max(0, Math.min(perType, remaining));
}

/**
 * Build the section's block instances. Preset blocks provide the baseline
 * ordering and defaults; the model's blocks overwrite them positionally by type,
 * so a section designed for three cards gets three filled cards rather than a
 * mix of generated and default copy.
 */
function buildBlocks(
  manifest: SectionManifest,
  content: SectionContent
): { blocks: ComposedBlock[]; blockSettingDefs: Map<string, SettingDef[]> } {
  const defsByType = new Map(manifest.blocks.map((def) => [def.type, def]));
  const blocks: ComposedBlock[] = [];
  const blockSettingDefs = new Map<string, SettingDef[]>();
  const counts = new Map<string, number>();

  const preset = manifest.presets[0];
  const generatedByType = new Map<string, SectionContent['blocks']>();
  for (const block of content.blocks) {
    const list = generatedByType.get(block.type) ?? [];
    list.push(block);
    generatedByType.set(block.type, list);
  }

  /** Preset order first, then any extra generated blocks the section allows. */
  const queue: Array<{ type: string; presetSettings: Record<string, unknown> }> = [];
  for (const presetBlock of preset?.blocks ?? []) {
    if (defsByType.has(presetBlock.type)) {
      queue.push({ type: presetBlock.type, presetSettings: presetBlock.settings });
    }
  }
  for (const [type, generated] of generatedByType) {
    if (!defsByType.has(type)) continue;
    const inPreset = queue.filter((q) => q.type === type).length;
    for (let i = inPreset; i < generated.length; i += 1) {
      queue.push({ type, presetSettings: {} });
    }
  }

  const consumed = new Map<string, number>();
  for (const item of queue) {
    const def = defsByType.get(item.type);
    if (!def) continue;
    const used = counts.get(item.type) ?? 0;
    if (used >= blockLimit(manifest, def, blocks.length)) continue;

    const position = consumed.get(item.type) ?? 0;
    consumed.set(item.type, position + 1);
    const generated = generatedByType.get(item.type)?.[position]?.settings ?? {};

    const settings = mergeSettings(def.settings, item.presetSettings, generated);
    enableVisibilityToggles(def.settings, settings);

    const id = `${item.type}_${used + 1}`;
    counts.set(item.type, used + 1);
    blocks.push({ id, type: item.type, settings });
    blockSettingDefs.set(id, def.settings);
  }

  return { blocks, blockSettingDefs };
}

/**
 * Generate images for every `image_picker` slot that has a prompt, and remove
 * the prompt text from the settings map — a prompt is not a valid Shopify image
 * reference, so it must never survive into the template.
 */
function buildImages(
  slots: ImageSlot[],
  content: SectionContent,
  blocks: ComposedBlock[],
  instanceId: string
): ComposedImage[] {
  const images: ComposedImage[] = [];
  const sectionSlots = slots.filter((slot) => !slot.blockType);
  const blockSlots = slots.filter((slot) => slot.blockType);

  for (const slot of sectionSlots) {
    const prompt = content.imagePrompts[slot.id];
    if (!prompt) continue;
    const image = buildSlotImage({ slot, prompt, seed: `${instanceId}-${slot.id}` });
    if (image) images.push(image);
  }

  // Block-level prompts arrive as that block's own setting value, so each block
  // instance gets a distinct image instead of all sharing one flat key.
  for (const block of blocks) {
    for (const slot of blockSlots) {
      if (slot.blockType !== block.type) continue;
      const raw = block.settings[slot.id] ?? content.imagePrompts[slot.id];
      delete block.settings[slot.id];
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const image = buildSlotImage({
        slot,
        prompt: raw,
        blockId: block.id,
        seed: `${instanceId}-${block.id}-${slot.id}`,
      });
      if (image) images.push(image);
    }
  }

  return images;
}

/** Flatten the copy the merchant would recognise, for the structured preview. */
function buildPreview(
  manifest: SectionManifest,
  settings: Record<string, SettingValue>,
  blocks: ComposedBlock[],
  blockSettingDefs: Map<string, SettingDef[]>
): PreviewField[] {
  const fields: PreviewField[] = [];

  const collect = (defs: SettingDef[], values: Record<string, SettingValue>, prefix = '') => {
    for (const def of defs) {
      if (!TEXT_TYPES.has(def.type)) continue;
      if (PREVIEW_SKIP.test(def.id)) continue;
      const value = values[def.id];
      if (value === undefined) continue;
      const text = toPlainText(value);
      if (!text) continue;
      fields.push({ label: `${prefix}${def.label ?? def.id}`, value: text });
    }
  };

  collect(manifest.settings, settings);
  blocks.forEach((block, index) => {
    collect(blockSettingDefs.get(block.id) ?? [], block.settings, `Block ${index + 1} · `);
  });

  return fields;
}

/**
 * Fill one planned slot: ask the model for copy, validate it against the
 * section's real schema, generate its images, and return a template-ready
 * section.
 */
export async function fillSection(input: {
  provider: AIProvider;
  brief: StoreBrief;
  planned: PlannedSection;
  abortSignal?: AbortSignal;
}): Promise<ComposedSection> {
  const { provider, brief, planned } = input;
  const { match } = planned;
  const manifest = match.manifest;

  const content = await provider.fillSection({
    manifest,
    displayName: match.displayName,
    role: planned.role,
    brief,
    abortSignal: input.abortSignal,
  });

  const preset = manifest.presets[0];
  const settings = mergeSettings(manifest.settings, preset?.settings ?? {}, content.settings);
  enableVisibilityToggles(manifest.settings, settings);

  const { blocks, blockSettingDefs } = buildBlocks(manifest, content);
  const images = buildImages(match.imageSlots, content, blocks, planned.instanceId);

  return {
    instanceId: planned.instanceId,
    sectionType: match.sectionType,
    displayName: match.displayName,
    role: planned.role,
    styleFamily: match.styleFamily,
    similarity: match.similarity,
    settings,
    blocks,
    images,
    preview: buildPreview(manifest, settings, blocks, blockSettingDefs),
    needsShopifyData: match.needsShopifyData,
  };
}
