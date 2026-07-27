import 'server-only';

/**
 * Deterministic slot planning: brief + vector matches → the ordered list of
 * sections that make up the home page.
 *
 * No model call happens here. The model proposes a role outline in the brief;
 * this module reconciles that outline against what the library can actually
 * supply, and enforces the rules that keep a composed page coherent:
 *
 *   1. Hero first, always.
 *   2. One section per role — a page must not be eight variations of a hero.
 *   3. One style family, backfilled from `generic` when a role isn't covered.
 *   4. Each section type used at most once.
 */

import { matchRole } from '@/lib/sections/library';
import { buildRoleQuery } from '@/lib/sections/corpus';
import { FALLBACK_FAMILY, PRIMARY_FAMILIES, SECTION_ROLES } from '@/lib/sections/types';
import type { MatchedSection, SectionRole, StyleFamily } from '@/lib/sections/types';
import type { StoreBrief } from '@/lib/ai/schema';
import type { AIProvider } from '@/lib/ai/types';

/** How many candidates to pull per role, so dedupe has something to fall back on. */
const CANDIDATES_PER_ROLE = 4;

/**
 * Roles appended when the brief's outline is shorter than the requested section
 * count. Ordered as a sensible home page reads, and every one of them is covered
 * by `generic` so a backfill can always be satisfied.
 */
const FILLER_ROLES: SectionRole[] = [
  'hero',
  'trust',
  'features',
  'product-grid',
  'story',
  'testimonial',
  'gallery',
  'faq',
  'promo',
  'newsletter',
];

/** A planned slot plus the section chosen for it. */
export interface PlannedSection {
  instanceId: string;
  role: SectionRole;
  match: MatchedSection;
}

export interface SectionPlan {
  styleFamily: StyleFamily;
  sections: PlannedSection[];
}

/**
 * The brief's roles, cleaned up: hero first, no duplicates, padded from
 * {@link FILLER_ROLES} up to `count`, then truncated.
 */
export function planRoles(brief: StoreBrief, count: number): SectionRole[] {
  const valid = new Set<SectionRole>(SECTION_ROLES);
  const ordered: SectionRole[] = ['hero'];
  const seen = new Set<SectionRole>(ordered);

  for (const role of brief.roles) {
    if (!valid.has(role) || seen.has(role)) continue;
    ordered.push(role);
    seen.add(role);
  }
  for (const role of FILLER_ROLES) {
    if (ordered.length >= count) break;
    if (seen.has(role)) continue;
    ordered.push(role);
    seen.add(role);
  }

  return ordered.slice(0, count);
}

/**
 * Lock the style family. The brief's preference wins when it names a family that
 * can carry a whole page; otherwise we fall back to the first primary family
 * rather than letting a thin family (luxury covers 4 roles, premium 3) leave
 * most slots empty.
 */
export function lockStyleFamily(brief: StoreBrief): StyleFamily {
  const preferred = brief.styleFamily as StyleFamily;
  return PRIMARY_FAMILIES.includes(preferred) ? preferred : PRIMARY_FAMILIES[0];
}

/** `editorial-hero` → `editorial_hero_1`, unique within the template. */
function instanceIdFor(sectionType: string, used: Map<string, number>): string {
  const base = sectionType.replace(/[^a-z0-9]+/gi, '_').toLowerCase();
  const next = (used.get(base) ?? 0) + 1;
  used.set(base, next);
  return `${base}_${next}`;
}

/**
 * Pick one section per role.
 *
 * Roles are embedded in a single batch (one round trip) and matched
 * sequentially, because the choice for a later role depends on what earlier
 * roles already consumed. Sections needing live Shopify data are excluded — a
 * brand-new store has no products, so those sections would render empty.
 */
export async function planSections(input: {
  provider: AIProvider;
  brief: StoreBrief;
  count: number;
  abortSignal?: AbortSignal;
}): Promise<SectionPlan> {
  const { provider, brief, count } = input;

  const styleFamily = lockStyleFamily(brief);
  const roles = planRoles(brief, count);

  const embeddings = await provider.embed(
    roles.map((role) =>
      buildRoleQuery({
        role,
        industry: brief.industry,
        aesthetic: brief.aesthetic,
        audience: brief.audience,
      })
    )
  );

  const usedTypes = new Set<string>();
  const usedIds = new Map<string, number>();
  const sections: PlannedSection[] = [];

  for (let i = 0; i < roles.length; i += 1) {
    const role = roles[i];
    const candidates = await matchRole(embeddings[i], role, {
      family: styleFamily,
      limit: CANDIDATES_PER_ROLE,
      excludeNeedsData: true,
    });

    // Prefer an unused section; if every candidate for this role is already on
    // the page, drop the slot rather than repeat a section.
    const match = candidates.find((c) => !usedTypes.has(c.sectionType));
    if (!match) continue;

    usedTypes.add(match.sectionType);
    sections.push({
      instanceId: instanceIdFor(match.sectionType, usedIds),
      role,
      match,
    });
  }

  return { styleFamily, sections };
}

/** Re-exported so the route can report which family backfilled a slot. */
export { FALLBACK_FAMILY };
