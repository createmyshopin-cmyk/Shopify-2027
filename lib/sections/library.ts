import 'server-only';

/**
 * Server-side access to the indexed section library.
 *
 * Reads go through the admin client because the library is shared, immutable
 * reference data rather than user rows — there is nothing user-scoped to
 * enforce, and the composer runs inside a route handler that has already
 * authenticated the caller.
 */

import { getAdminClient } from '@/lib/billing/admin';
import { FALLBACK_FAMILY } from './types';
import type {
  MatchedSection,
  SectionManifest,
  SectionRole,
  StyleFamily,
} from './types';

/** The shape `match_theme_sections` returns (snake_case, straight from PostgREST). */
interface MatchRow {
  section_type: string;
  display_name: string;
  style_family: string;
  roles: string[];
  schema_json: SectionManifest;
  image_slots: MatchedSection['imageSlots'];
  max_blocks: number | null;
  needs_shopify_data: boolean;
  similarity: number;
}

function toMatchedSection(row: MatchRow): MatchedSection {
  return {
    sectionType: row.section_type,
    displayName: row.display_name,
    styleFamily: row.style_family as StyleFamily,
    roles: row.roles as SectionRole[],
    manifest: row.schema_json,
    imageSlots: row.image_slots ?? [],
    maxBlocks: row.max_blocks ?? undefined,
    needsShopifyData: row.needs_shopify_data,
    similarity: row.similarity,
  };
}

export interface MatchOptions {
  /** Restrict to one style family — this is the family lock. */
  family?: StyleFamily | null;
  /** Restrict to sections tagged with this page role. */
  role?: SectionRole | null;
  limit?: number;
  threshold?: number;
  /** Drop sections that need live products/collections. */
  excludeNeedsData?: boolean;
}

/** Cosine-similarity search over the section library. */
export async function matchSections(
  embedding: number[],
  options: MatchOptions = {}
): Promise<MatchedSection[]> {
  const client = getAdminClient();

  const { data, error } = await client.database.rpc('match_theme_sections', {
    query_embedding: embedding,
    match_count: options.limit ?? 6,
    match_threshold: options.threshold ?? 0.15,
    family_filter: options.family ?? null,
    role_filter: options.role ?? null,
    exclude_needs_data: options.excludeNeedsData ?? false,
  });

  if (error) {
    throw new Error(
      `Section match failed: ${error.message ?? String(error)}. ` +
        'Has migrations/20260727120000_theme-sections.sql been applied and ' +
        'scripts/index-sections.mts been run?'
    );
  }

  return ((data ?? []) as MatchRow[]).map(toMatchedSection);
}

/**
 * Match one role, preferring the locked family and falling back to `generic`
 * when the family has no section for that role. This is what lets a page lock
 * onto `editorial` (12 of 15 roles) and still fill a `newsletter` slot.
 */
export async function matchRole(
  embedding: number[],
  role: SectionRole,
  options: Omit<MatchOptions, 'role'> = {}
): Promise<MatchedSection[]> {
  const inFamily = await matchSections(embedding, { ...options, role });
  if (inFamily.length) return inFamily;

  if (!options.family || options.family === FALLBACK_FAMILY) return [];
  return matchSections(embedding, { ...options, role, family: FALLBACK_FAMILY });
}

/** How many sections are indexed — used to give a clear "run the indexer" error. */
export async function countIndexedSections(): Promise<number> {
  const client = getAdminClient();
  const { data, error } = await client.database
    .from('theme_sections')
    .select('section_type');
  if (error) return 0;
  return (data ?? []).length;
}
