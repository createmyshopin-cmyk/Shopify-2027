/**
 * Types for the Horizon Pro section library — the indexed, embeddable view of
 * `base theme/sections/*.liquid` that the prompt→compose flow matches against.
 *
 * Isomorphic on purpose: the offline indexer, the server-side matcher, and the
 * structured preview all share these shapes, so nothing here may import
 * `server-only` or Node built-ins.
 */

/**
 * Filename-prefix design families in the base theme. Composition locks ONE
 * family per page so the eight sections look like they belong together.
 */
export type StyleFamily =
  | 'editorial'
  | 'pastel'
  | 'luxury'
  | 'neeloos'
  | 'wave'
  | 'premium'
  | 'generic';

export const STYLE_FAMILIES: StyleFamily[] = [
  'editorial',
  'pastel',
  'luxury',
  'neeloos',
  'wave',
  'premium',
  'generic',
];

/**
 * Families with enough role coverage to carry a whole homepage on their own.
 * Measured against the indexed library: editorial covers 12 roles and pastel 9,
 * while luxury/neeloos/premium/wave cover only 3–6 and would leave slots empty.
 * The composer locks onto one of these and backfills from `generic` (which spans
 * all 15 roles) when a role has no in-family section.
 */
export const PRIMARY_FAMILIES: StyleFamily[] = ['editorial', 'pastel'];

/** Family used to backfill roles the locked family cannot cover. */
export const FALLBACK_FAMILY: StyleFamily = 'generic';

/**
 * What a section *does* on a page. The composer fills one slot per role, which
 * is what stops a homepage from being eight variations of the same hero.
 */
export type SectionRole =
  | 'hero'
  | 'trust'
  | 'features'
  | 'story'
  | 'product-grid'
  | 'collection-grid'
  | 'testimonial'
  | 'ugc'
  | 'comparison'
  | 'faq'
  | 'promo'
  | 'marquee'
  | 'newsletter'
  | 'gallery'
  | 'content';

export const SECTION_ROLES: SectionRole[] = [
  'hero',
  'trust',
  'features',
  'story',
  'product-grid',
  'collection-grid',
  'testimonial',
  'ugc',
  'comparison',
  'faq',
  'promo',
  'marquee',
  'newsletter',
  'gallery',
  'content',
];

/** A `{% schema %}` setting that carries an `id` (headers/paragraphs are dropped). */
export interface SettingDef {
  id: string;
  type: string;
  label?: string;
  /** Theme Editor help text — carries the recommended image size for pickers. */
  info?: string;
  default?: unknown;
  /** Raw `visible_if` expression, e.g. `{{ section.settings.show_heading }}`. */
  visibleIf?: string;
  /** For `select`/`radio` — the permitted values. */
  options?: string[];
  min?: number;
  max?: number;
}

/** One block type a section accepts, with its own settings. */
export interface BlockDef {
  type: string;
  name?: string;
  /** Per-block-type cap (`"limit"` in the schema). */
  limit?: number;
  settings: SettingDef[];
}

/** A preset's block entry — the safe starting point for generation. */
export interface PresetBlock {
  type: string;
  settings: Record<string, unknown>;
}

export interface PresetDef {
  name: string;
  settings: Record<string, unknown>;
  blocks: PresetBlock[];
}

/** An image the composer can generate for this section. */
export interface ImageSlot {
  /** The `image_picker` setting id. */
  id: string;
  /** Block type when the slot lives inside a block, else null (section-level). */
  blockType: string | null;
  label: string;
  /** Parsed from the setting's `info` text ("Recommended: 1200 × 1600px") when present. */
  recommendedWidth?: number;
  recommendedHeight?: number;
}

/**
 * The flattened, machine-usable view of one section's `{% schema %}`. Stored as
 * `schema_json` so the composer can validate generated content against the real
 * schema instead of trusting the model.
 */
export interface SectionManifest {
  name: string;
  settings: SettingDef[];
  blocks: BlockDef[];
  presets: PresetDef[];
  maxBlocks?: number;
  /**
   * True when the section uses Shopify's nested `blocks`/`block_order` shape
   * (`"@theme"` / `"@app"` block refs). The composer skips these for now —
   * they need recursive block emission.
   */
  nestedBlocks: boolean;
}

/** A parsed section, pre-embedding. Produced by the offline indexer. */
export interface ParsedSection {
  sectionType: string;
  displayName: string;
  styleFamily: StyleFamily;
  roles: SectionRole[];
  manifest: SectionManifest;
  imageSlots: ImageSlot[];
  maxBlocks?: number;
  needsShopifyData: boolean;
  /** The text that gets embedded. */
  corpus: string;
}

/** A row returned by the `match_theme_sections` RPC. */
export interface MatchedSection {
  sectionType: string;
  displayName: string;
  styleFamily: StyleFamily;
  roles: SectionRole[];
  manifest: SectionManifest;
  imageSlots: ImageSlot[];
  maxBlocks?: number;
  /** True when the section renders live products/collections a new store lacks. */
  needsShopifyData: boolean;
  similarity: number;
}
