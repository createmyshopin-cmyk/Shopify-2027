/**
 * Build the text that gets embedded for a section.
 *
 * Quality here decides match quality. The most descriptive signal in the base
 * theme is the preset's default copy — "Slip-resistant design keeps glasses
 * secure" says far more about what a section is for than its filename does — so
 * the corpus leans on it heavily.
 */

import type { SectionManifest, SectionRole, StyleFamily } from './types';

/** Cap the corpus so one verbose section can't dominate the embedding space. */
const MAX_PRESET_STRINGS = 24;
const MAX_CORPUS_CHARS = 2000;

function presetCopy(manifest: SectionManifest): string[] {
  const strings: string[] = [];

  for (const preset of manifest.presets) {
    const values = [
      ...Object.values(preset.settings),
      ...preset.blocks.flatMap((block) => Object.values(block.settings)),
    ];
    for (const value of values) {
      if (typeof value !== 'string') continue;
      const text = value.replace(/<[^>]+>/g, ' ').trim();
      // Skip colors, urls, and enum-ish tokens — they carry no semantics.
      if (!text || text.length < 4) continue;
      if (/^#[0-9a-f]{3,8}$/i.test(text)) continue;
      if (/^(shopify:|https?:|\/)/i.test(text)) continue;
      if (!/\s/.test(text) && text.length < 12) continue;
      strings.push(text);
    }
  }

  return Array.from(new Set(strings)).slice(0, MAX_PRESET_STRINGS);
}

/**
 * Compose the embedding text: identity, roles, family, what the merchant can
 * configure, and — most importantly — the preset's real marketing copy.
 */
export function buildCorpus(input: {
  sectionType: string;
  displayName: string;
  styleFamily: StyleFamily;
  roles: SectionRole[];
  manifest: SectionManifest;
}): string {
  const { sectionType, displayName, styleFamily, roles, manifest } = input;

  const settingLabels = Array.from(
    new Set(manifest.settings.map((s) => s.label).filter(Boolean) as string[])
  ).slice(0, 20);

  const blockNames = Array.from(
    new Set(manifest.blocks.map((b) => b.name ?? b.type))
  );

  const examples = presetCopy(manifest);

  const parts = [
    `Section: ${displayName}`,
    `Type: ${sectionType.replace(/-/g, ' ')}`,
    `Style family: ${styleFamily}`,
    `Page roles: ${roles.join(', ')}`,
    blockNames.length ? `Repeatable blocks: ${blockNames.join(', ')}` : '',
    settingLabels.length ? `Configurable: ${settingLabels.join(', ')}` : '',
    examples.length ? `Example content: ${examples.join(' · ')}` : '',
  ].filter(Boolean);

  return parts.join('\n').slice(0, MAX_CORPUS_CHARS);
}

/**
 * The query text embedded for one page role. Mirrors the corpus phrasing so
 * role queries and section corpora land in the same region of vector space.
 */
export function buildRoleQuery(input: {
  role: SectionRole;
  industry: string;
  aesthetic: string;
  audience?: string;
}): string {
  const { role, industry, aesthetic, audience } = input;
  return [
    `Page roles: ${role}`,
    `Section for a ${aesthetic} ${industry} store`,
    audience ? `Audience: ${audience}` : '',
    `Style family: ${aesthetic}`,
  ]
    .filter(Boolean)
    .join('\n');
}
