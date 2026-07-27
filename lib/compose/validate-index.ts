/**
 * Validate a composed `templates/index.json` against the real `{% schema %}` of
 * every section it references.
 *
 * This is the gap `validateTheme` (`lib/shopify/validate.ts`) leaves open: that
 * function confirms `editorial-hero` EXISTS, never that `editorial-hero` declares
 * the setting ids the template hands it. `lib/compose/fill.ts` is strict on the
 * generation path, but `/api/compose/export` accepts a client-supplied `sections`
 * array that bypasses it entirely — so the check has to happen on the template.
 *
 * Every rule here was calibrated against the base theme's own shipped
 * `templates/index.json`, a working 13-section homepage. Anything that file does
 * is legal by definition; see the notes on `text`-holding-HTML, `shopify://` file
 * refs, and empty `color_scheme` values below.
 *
 * Isomorphic and pure — the caller supplies the manifests.
 */

import {
  FILE_REF_TYPES,
  OPTION_TYPES,
  isShopifyFileRef,
  settingTypeMatches,
} from '@/lib/sections/setting-values';
import type { BlockDef, SectionManifest, SettingDef } from '@/lib/sections/types';
import type { TemplatableSection } from './template';

/**
 * A finding against the composed template.
 *
 * `severity` is what makes the "rules block, AI warns" split safe to tighten
 * later: a rule whose real-world precision we are not certain of can ship as a
 * `warning` and still be surfaced, without ever trapping a user behind a
 * disabled download button.
 */
export interface TemplateIssue {
  severity: 'error' | 'warning';
  /** Template section instance id, so the UI can name the section. */
  instanceId: string;
  sectionType: string;
  message: string;
}

/**
 * `snippets/spacing-style.liquid` reads these on every section that declares
 * them; omitting them collapses the section's vertical rhythm. Mirrors
 * `REQUIRED_SPACING_IDS` in `./fill.ts` — the writer that puts them there.
 *
 * Only 9 of the base theme's 13 shipped homepage sections declare these at all,
 * so the rule is conditional on the schema declaring them.
 */
const SPACING_IDS = ['padding-block-start', 'padding-block-end'];

/** An http(s) URL — never valid in a Shopify file-reference setting. */
const HTTP_URL = /^https?:\/\//i;

export function validateCompositionTemplate(
  sections: TemplatableSection[],
  manifests: Map<string, SectionManifest>,
  definedColorSchemes: Set<string>
): TemplateIssue[] {
  const issues: TemplateIssue[] = [];

  if (sections.length === 0) {
    return [
      {
        severity: 'error',
        instanceId: '',
        sectionType: '',
        message: 'The composition has no sections.',
      },
    ];
  }

  const seenInstanceIds = new Set<string>();

  for (const section of sections) {
    const { instanceId, sectionType } = section;
    const add = (severity: TemplateIssue['severity'], message: string) =>
      issues.push({ severity, instanceId, sectionType, message });

    if (seenInstanceIds.has(instanceId)) {
      add('error', `Duplicate section instance id "${instanceId}".`);
      continue;
    }
    seenInstanceIds.add(instanceId);

    const manifest = manifests.get(sectionType);
    if (!manifest) {
      add(
        'error',
        `Section "${sectionType}" is missing from the base theme, or its {% schema %} could not be parsed.`
      );
      continue;
    }

    validateSettings({
      defs: manifest.settings,
      values: section.settings,
      definedColorSchemes,
      label: null,
      add,
    });

    // Spacing settings the section declares but the template omits.
    const declared = new Set(manifest.settings.map((d) => d.id));
    for (const id of SPACING_IDS) {
      if (declared.has(id) && !(id in section.settings)) {
        add('warning', `Missing "${id}" — the section's spacing will collapse.`);
      }
    }

    validateBlocks(manifest, section, definedColorSchemes, add);
  }

  return issues;
}

/** Check one settings map (section-level or block-level) against its defs. */
function validateSettings(input: {
  defs: SettingDef[];
  values: Record<string, string | number | boolean>;
  definedColorSchemes: Set<string>;
  /** Block prefix for messages, e.g. `Block "item_1"`. Null at section level. */
  label: string | null;
  add: (severity: TemplateIssue['severity'], message: string) => void;
}): void {
  const { defs, values, definedColorSchemes, label, add } = input;
  const byId = new Map(defs.map((def) => [def.id, def]));
  const where = label ? `${label} setting` : 'Setting';

  for (const [id, value] of Object.entries(values)) {
    const def = byId.get(id);

    // An id the schema does not declare is silently dropped by Shopify — the
    // copy simply never appears on the page, with no error anywhere.
    if (!def) {
      add('error', `${where} "${id}" is not declared by this section's schema.`);
      continue;
    }

    if (!settingTypeMatches(def, value)) {
      add(
        'error',
        `${where} "${id}" is declared as ${def.type} but holds ${typeof value} (${JSON.stringify(value)}).`
      );
      continue;
    }

    // Off-list select/radio values break the Theme Editor's dropdown.
    if (OPTION_TYPES.has(def.type) && def.options?.length && typeof value === 'string') {
      if (!def.options.includes(value)) {
        add(
          'error',
          `${where} "${id}" is "${value}", which is not one of its options (${def.options.join(', ')}).`
        );
        continue;
      }
    }

    if (def.type === 'range' && typeof value === 'number') {
      if (typeof def.min === 'number' && value < def.min) {
        add('error', `${where} "${id}" is ${value}, below its minimum of ${def.min}.`);
        continue;
      }
      if (typeof def.max === 'number' && value > def.max) {
        add('error', `${where} "${id}" is ${value}, above its maximum of ${def.max}.`);
        continue;
      }
    }

    // File pickers accept `shopify://…` or blank. A generated ImageKit URL or a
    // leftover image prompt here produces a broken image in Shopify — this is
    // the failure mode `IMAGE_PICKER_LIMITATION` in `./template.ts` exists for.
    if (FILE_REF_TYPES.has(def.type) && !isShopifyFileRef(value)) {
      const detail = HTTP_URL.test(String(value))
        ? 'a URL — Shopify needs a file uploaded to the store'
        : 'not a Shopify file reference';
      add('error', `${where} "${id}" holds ${detail} (${JSON.stringify(value)}).`);
      continue;
    }

    // An undefined scheme name emits no colour CSS for the section. Blank is
    // fine and common — Shopify falls back to the group's first scheme, and 6 of
    // the base theme's own homepage sections ship `color_scheme: ""`.
    if (def.type === 'color_scheme' && typeof value === 'string' && value !== '') {
      if (definedColorSchemes.size > 0 && !definedColorSchemes.has(value)) {
        add(
          'error',
          `${where} "${id}" references colour scheme "${value}", which the theme does not define.`
        );
        continue;
      }
    }
    // Deliberately NOT flagged: markup inside a `text`/`textarea` setting. It
    // looks wrong, but the base theme's own shipped homepage does it in 6 of 13
    // sections (Shopify renders those through `| strip_html`), and
    // `coerceSetting` in `./fill.ts` already unwraps it on the generation path.
    // Warning on it produced 25 findings against a known-good file — noise that
    // would teach users to ignore the warnings that matter.
  }
}

/** Check block types, counts, ids, and each block's own settings. */
function validateBlocks(
  manifest: SectionManifest,
  section: TemplatableSection,
  definedColorSchemes: Set<string>,
  add: (severity: TemplateIssue['severity'], message: string) => void
): void {
  const defsByType = new Map<string, BlockDef>(manifest.blocks.map((b) => [b.type, b]));
  const counts = new Map<string, number>();
  const seenIds = new Set<string>();

  if (section.blocks.length > 0 && manifest.blocks.length === 0) {
    add('error', `Section has ${section.blocks.length} block(s) but its schema declares none.`);
    return;
  }

  for (const block of section.blocks) {
    if (seenIds.has(block.id)) {
      add('error', `Duplicate block id "${block.id}".`);
      continue;
    }
    seenIds.add(block.id);

    const def = defsByType.get(block.type);
    if (!def) {
      const known = manifest.blocks.map((b) => b.type).join(', ') || 'none';
      add(
        'error',
        `Block "${block.id}" has type "${block.type}", which this section does not declare (declares: ${known}).`
      );
      continue;
    }

    counts.set(block.type, (counts.get(block.type) ?? 0) + 1);

    validateSettings({
      defs: def.settings,
      values: block.settings,
      definedColorSchemes,
      label: `Block "${block.id}"`,
      add,
    });
  }

  if (manifest.maxBlocks !== undefined && section.blocks.length > manifest.maxBlocks) {
    add(
      'error',
      `Section has ${section.blocks.length} blocks but allows at most ${manifest.maxBlocks}.`
    );
  }

  for (const [type, count] of counts) {
    const limit = defsByType.get(type)?.limit;
    if (limit !== undefined && count > limit) {
      add('error', `Block type "${type}" appears ${count} times but is limited to ${limit}.`);
    }
  }
}

/** True when any issue blocks the export. */
export function hasBlockingIssues(issues: TemplateIssue[]): boolean {
  return issues.some((issue) => issue.severity === 'error');
}
