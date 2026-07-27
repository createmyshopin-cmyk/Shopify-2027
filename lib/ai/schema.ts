import { z } from 'zod';
import type { BuilderPage, PageType, PatchOperation } from './events';

/**
 * Zod schemas for every AI input/output boundary (AGENTS.md §6: validate all AI
 * output before acting on it). Nothing the model returns is trusted until it
 * passes through here.
 */

export const pageTypeSchema = z.enum([
  'home',
  'product',
  'collection',
  'cart',
  'checkout',
  'custom',
]);

export const builderPageSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9-]+$/, 'Page id must be a lowercase slug.'),
  label: z.string().min(1).max(60),
  type: pageTypeSchema,
  path: z.string().min(1).max(120),
});

/** A single chat turn coming from the client. */
export const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(8000),
});

/**
 * The project-level global theme: one shared stylesheet (design tokens,
 * reusable component classes, brand/logo treatment) plus a short style guide.
 * Generated once per project and reused so every page stays consistent.
 */
export const themeSpecSchema = z.object({
  css: z.string().min(1).max(30_000),
  styleGuide: z.string().min(1).max(5_000),
});

export type ThemeSpec = z.infer<typeof themeSpecSchema>;

/**
 * A UI design reference the user uploaded for the AI to recreate. Only the
 * storage URL crosses the wire — the server resolves the bytes itself, so the
 * browser never has to inline a multi-megabyte base64 payload in the request.
 */
export const designImageSchema = z.object({
  url: z.string().url().max(2000),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
});

export type DesignImageRef = z.infer<typeof designImageSchema>;

/** Body of a POST to `/api/ai`. */
export const aiRequestSchema = z.object({
  messages: z.array(chatMessageSchema).min(1).max(50),
  /** Page tabs that already exist in the editor. */
  pages: z.array(builderPageSchema).max(12).default([]),
  /** Id of the page currently open in the preview, if any. */
  activePageId: z.string().max(40).nullish(),
  /** The project's existing global theme, if one has been generated. */
  theme: themeSpecSchema.nullish(),
  /**
   * Current HTML of the open page, sent so a scoped edit can target existing
   * element ids instead of regenerating the whole page. Only the open page's
   * HTML is sent to keep the payload small.
   */
  activePageHtml: z.string().max(200_000).nullish(),
  /** A design mockup to analyze and reproduce as the generated page. */
  designImage: designImageSchema.nullish(),
});

export type AIRequest = z.infer<typeof aiRequestSchema>;

/** A stable builder id used to target an element/section for a scoped edit. */
const builderTargetIdSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/, 'Target id must be a builder id slug.');

/**
 * One scoped edit operation. Kept as a discriminated union so each op only
 * carries the fields it needs, and every field is length-bounded (AGENTS.md §6).
 */
export const patchOperationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('replace_inner'), targetId: builderTargetIdSchema, html: z.string().max(20_000) }),
  z.object({ op: z.literal('replace_outer'), targetId: builderTargetIdSchema, html: z.string().max(20_000) }),
  z.object({ op: z.literal('set_text'), targetId: builderTargetIdSchema, text: z.string().max(5_000) }),
  z.object({ op: z.literal('set_classes'), targetId: builderTargetIdSchema, className: z.string().max(2_000) }),
  z.object({
    op: z.literal('set_attribute'),
    targetId: builderTargetIdSchema,
    name: z.enum(['src', 'alt', 'href', 'title']),
    value: z.string().max(2_000),
  }),
]) satisfies z.ZodType<PatchOperation>;

/** The model's scoped-edit output: a small set of operations to apply in place. */
export const pagePatchSchema = z.object({
  operations: z.array(patchOperationSchema).min(1).max(30),
});

export type PagePatch = z.infer<typeof pagePatchSchema>;

/**
 * The model's decision for a turn: what to say, and whether/what to build. The
 * model returns this as JSON; we generate the actual page HTML in a second,
 * streamed call so only one page is ever produced per turn (product rule).
 */
export const turnPlanSchema = z.object({
  /** Conversational reply shown in the chat. Always present. */
  reply: z.string().min(1).max(4000),
  /**
   * - `chat`: just talk (answered a question / asked for clarification).
   * - `generate_page`: build a NEW page or fully replace one from scratch.
   * - `edit_page`: apply a small scoped change to the currently open page,
   *   preserving the rest of it (no full regeneration).
   */
  action: z.enum(['chat', 'generate_page', 'edit_page']),
  /**
   * When the user asked for a whole store, the full tab set to create. The first
   * page (or `targetPage`) is the only one generated this turn.
   */
  plannedPages: z.array(builderPageSchema).max(8).default([]),
  /** The single page to generate this turn (required when action is generate_page). */
  targetPage: builderPageSchema.nullish(),
});

export type TurnPlan = z.infer<typeof turnPlanSchema>;

/**
 * AI-driven Shopify section conversion (AGENTS.md §7/§10). During export, each
 * designed page region is turned into a real, editable Shopify section: the model
 * returns the section markup plus a STRUCTURED list of settings/blocks, and we
 * assemble the `{% schema %}` JSON deterministically so it is always valid and
 * exposes Theme-Editor controls (AGENTS.md §10: editable text → settings,
 * repeated cards → blocks).
 */

/** A Shopify schema setting the model may emit (safe subset we can render). */
export const sectionSettingSchema = z.object({
  type: z.enum([
    'text',
    'textarea',
    'richtext',
    'html',
    'image_picker',
    'url',
    'checkbox',
    'range',
    'color',
    'select',
    'number',
  ]),
  id: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z][a-z0-9_]*$/, 'Setting id must be a lowercase snake_case key.'),
  label: z.string().min(1).max(60),
  default: z.union([z.string().max(2000), z.number(), z.boolean()]).optional(),
  info: z.string().max(160).optional(),
  placeholder: z.string().max(120).optional(),
  options: z
    .array(z.object({ value: z.string().min(1).max(60), label: z.string().min(1).max(60) }))
    .max(12)
    .optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  unit: z.string().max(6).optional(),
});

export type SectionSetting = z.infer<typeof sectionSettingSchema>;

/** A repeatable block type within a section (e.g. a card, a nav link). */
export const sectionBlockSchema = z.object({
  type: z
    .string()
    .min(1)
    .max(30)
    .regex(/^[a-z][a-z0-9_]*$/, 'Block type must be a lowercase snake_case key.'),
  name: z.string().min(1).max(40),
  settings: z.array(sectionSettingSchema).max(15).default([]),
});

export type SectionBlock = z.infer<typeof sectionBlockSchema>;

/** The model's output for converting ONE page region into a Shopify section. */
export const shopifySectionSpecSchema = z.object({
  /** Human-facing section name shown in the Theme Editor. */
  name: z.string().min(1).max(24),
  /**
   * The section markup: Liquid + Tailwind. May reference `section.settings.*` and
   * iterate `section.blocks`. Must NOT include its own `{% schema %}` — we build
   * it from `settings`/`blocks`.
   */
  liquid: z.string().min(1).max(40_000),
  settings: z.array(sectionSettingSchema).max(20).default([]),
  blocks: z.array(sectionBlockSchema).max(6).default([]),
  /** Cap on total blocks a merchant can add (defaults sensibly when omitted). */
  maxBlocks: z.number().int().min(1).max(50).optional(),
});

export type ShopifySectionSpec = z.infer<typeof shopifySectionSpecSchema>;

/** One region to convert, sent to the `/api/shopify/sections` route. */
export const shopifySectionInputSchema = z.object({
  /** Unique id across the export so results map back to the right region. */
  ref: z.string().min(1).max(120),
  pageKey: z.string().min(1).max(40),
  pageType: pageTypeSchema,
  pageLabel: z.string().min(1).max(60),
  /** Where the region sits so the prompt can tailor the section. */
  role: z.enum(['header', 'footer', 'content']),
  kind: z.string().max(60).default('content'),
  html: z.string().min(1).max(40_000),
});

export type ShopifySectionRequestItem = z.infer<typeof shopifySectionInputSchema>;

/** Body of a POST to `/api/shopify/sections`. */
export const shopifySectionsRequestSchema = z.object({
  brandName: z.string().min(1).max(80),
  styleGuide: z.string().max(6000).nullish(),
  sections: z.array(shopifySectionInputSchema).min(1).max(40),
});

export type ShopifySectionsRequest = z.infer<typeof shopifySectionsRequestSchema>;

/**
 * Section-matching flow (prompt → matched Horizon Pro sections → composed
 * homepage). Two AI boundaries: extracting a brief from the prompt, and filling
 * one matched section's real schema with copy.
 */

/** The style families that can carry a whole homepage, plus the generic pool. */
export const styleFamilySchema = z.enum([
  'editorial',
  'pastel',
  'luxury',
  'neeloos',
  'wave',
  'premium',
  'generic',
]);

export const sectionRoleSchema = z.enum([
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
]);

/**
 * What the model extracts from a one-line store prompt. `aesthetic` drives the
 * style-family lock; `roles` is the model's suggested page outline, which the
 * deterministic planner then reconciles against what the library can supply.
 */
export const storeBriefSchema = z.object({
  brandName: z.string().min(1).max(60),
  industry: z.string().min(1).max(60),
  aesthetic: z.string().min(1).max(60),
  audience: z.string().max(120).default(''),
  tone: z.string().max(120).default(''),
  /** Short description used as image-prompt context. */
  summary: z.string().max(400).default(''),
  /** Suggested page outline, most important first. */
  roles: z.array(sectionRoleSchema).min(1).max(12),
  /** Preferred style family; the planner falls back when coverage is thin. */
  styleFamily: styleFamilySchema.default('editorial'),
});

export type StoreBrief = z.infer<typeof storeBriefSchema>;

/**
 * Generated content for ONE block instance of a section. `settings` is an
 * open record because valid ids differ per section — the composer validates
 * them against that section's real manifest, so nothing unknown survives.
 */
export const sectionBlockContentSchema = z.object({
  type: z.string().min(1).max(40),
  settings: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean()])),
});

/**
 * The model's output for filling one matched section. Image prompts are keyed
 * by `image_picker` setting id and turned into ImageKit URLs by the composer.
 */
export const sectionContentSchema = z.object({
  settings: z
    .record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean()]))
    .default({}),
  blocks: z.array(sectionBlockContentSchema).max(12).default([]),
  /** setting id → text-to-image prompt. */
  imagePrompts: z.record(z.string(), z.string().max(400)).default({}),
});

export type SectionContent = z.infer<typeof sectionContentSchema>;

/**
 * One AI judgment about a finished composition. Advisory only — these render as
 * non-blocking warnings, so a false positive can never stop a download.
 *
 * `instanceId` is nullable because a finding about the page as a whole ("the
 * newsletter sits above the hero") belongs to no single section.
 */
export const compositionFindingSchema = z.object({
  severity: z.enum(['warning', 'note']),
  /** Which composed section the finding is about, or null for page-level. */
  instanceId: z.string().max(80).nullish(),
  message: z.string().min(1).max(300),
});

export type CompositionFinding = z.infer<typeof compositionFindingSchema>;

/** The model's review of a composed home page. Capped so the UI stays scannable. */
export const compositionReviewSchema = z.object({
  findings: z.array(compositionFindingSchema).max(12).default([]),
});

export type CompositionReview = z.infer<typeof compositionReviewSchema>;

/** Body of a POST to `/api/compose`. */
export const composeRequestSchema = z.object({
  prompt: z.string().min(3).max(2000),
  projectId: z.string().uuid().nullish(),
  /** How many sections to compose for the homepage. */
  sectionCount: z.number().int().min(3).max(12).default(8),
});

export type ComposeRequest = z.infer<typeof composeRequestSchema>;

/** A section setting value as it appears in a Shopify JSON template. */
const settingValueSchema = z.union([z.string().max(4000), z.number(), z.boolean()]);

/**
 * A composed section arriving back from the client at `/api/compose/export`.
 *
 * The client is echoing what `/api/compose` streamed to it, but it is still an
 * untrusted boundary — `instanceId` and `sectionType` become keys and `type`
 * values inside `templates/index.json`, so both are constrained to the Shopify
 * handle shape. `validateTheme` then confirms every `sectionType` resolves to a
 * real section file. Preview-only fields (`images`, `preview`) are dropped
 * because the exported template never carries them.
 */
export const composedSectionSchema = z.object({
  instanceId: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid section instance id.'),
  sectionType: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, 'Invalid section type.'),
  settings: z.record(z.string().max(80), settingValueSchema).default({}),
  blocks: z
    .array(
      z.object({
        id: z
          .string()
          .min(1)
          .max(80)
          .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid block id.'),
        type: z.string().min(1).max(80),
        settings: z.record(z.string().max(80), settingValueSchema).default({}),
      })
    )
    .max(24)
    .default([]),
});

export type ComposedSectionInput = z.infer<typeof composedSectionSchema>;

// Re-export the shared runtime types for convenience.
export type { BuilderPage, PageType };
