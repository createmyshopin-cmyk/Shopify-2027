/**
 * Classify a parsed section into a style family and a set of page roles.
 *
 * Both are derived deterministically from the section's own filename and
 * schema — no model call. The roles feed the composer's one-slot-per-role rule
 * and the family lock keeps a composed homepage visually coherent.
 */

import type {
  SectionManifest,
  SectionRole,
  StyleFamily,
} from './types';
import { STYLE_FAMILIES } from './types';

/**
 * Sections bound to a specific template, a section group, or Shopify internals.
 * They can't be dropped into a homepage `templates/index.json`, so the indexer
 * skips them entirely.
 */
const EXCLUDED_PREFIXES = [
  'main-',
  'header',
  'footer',
  'password',
  'predictive-search',
  'search-',
  'section-rendering-',
  'product-information',
];

const EXCLUDED_EXACT = new Set(['_blocks', 'section']);

/** True when a section is not eligible for homepage composition. */
export function isExcludedSection(sectionType: string): boolean {
  if (EXCLUDED_EXACT.has(sectionType)) return true;
  return EXCLUDED_PREFIXES.some((prefix) => sectionType.startsWith(prefix));
}

/**
 * Sections that render live store data (products, collections, recommendations).
 * A brand-new store has none of it, so the composer deprioritizes these.
 */
const SHOPIFY_DATA_PATTERN = /collections\[|all_products|recommendations/;

export function needsShopifyData(liquid: string): boolean {
  return SHOPIFY_DATA_PATTERN.test(liquid);
}

/**
 * Style family from the filename prefix — `editorial-hero` → `editorial`.
 * Anything outside the known families is `generic`, which still participates in
 * matching but never wins the family lock.
 */
export function styleFamilyOf(sectionType: string): StyleFamily {
  const prefix = sectionType.split('-')[0];
  const match = STYLE_FAMILIES.find((family) => family === prefix);
  if (match && match !== 'generic') return match;
  // `comparison-waves`, `hero-wave` etc. belong to the wave family by suffix.
  if (/waves?$/.test(sectionType)) return 'wave';
  return 'generic';
}

/**
 * Keyword → role map. Matched against the section's display name and its
 * repeatable block names only — NOT setting labels or preset copy. Those two are
 * far too noisy: nearly every section has a "Heading" setting and mentions
 * products somewhere in its defaults, which made almost everything match almost
 * every role. Name and block names describe what a section *is*.
 */
const ROLE_KEYWORDS: Record<SectionRole, string[]> = {
  hero: ['hero', 'slideshow', 'banner', 'above the fold'],
  trust: ['trust', 'guarantee', 'shipping', 'returns', 'usp', 'icon bar', 'badge'],
  features: ['feature', 'benefit', 'highlight', 'value prop'],
  story: ['story', 'about', 'mission', 'founder', 'heritage', 'craft', 'journal', 'blog'],
  'product-grid': ['product', 'bestseller', 'catalog'],
  'collection-grid': ['collection', 'category', 'categories', 'shop by'],
  testimonial: ['testimonial', 'review', 'quote', 'rating'],
  ugc: ['ugc', 'instagram', 'social', 'shoppable', 'community'],
  comparison: ['comparison', 'compare', 'before', 'after', 'versus'],
  faq: ['faq', 'question', 'accordion'],
  promo: ['promo', 'offer', 'sale', 'discount', 'countdown', 'announcement', 'cta'],
  marquee: ['marquee', 'ticker', 'scrolling', 'logo'],
  newsletter: ['newsletter', 'subscribe', 'signup', 'sign up'],
  gallery: ['gallery', 'lookbook', 'mosaic', 'carousel', 'image grid'],
  // Deliberately narrow — `content` is the fallback, not a catch-all keyword.
  content: ['rich text', 'text block', 'editorial text'],
};

/**
 * Roles this section can fill, most-specific first. Every section gets at least
 * `content` so nothing is unmatchable, and the order is stable so composition
 * is deterministic.
 */
export function rolesOf(sectionType: string, manifest: SectionManifest): SectionRole[] {
  const haystack = [
    sectionType.replace(/-/g, ' '),
    manifest.name,
    ...manifest.blocks.map((b) => b.name ?? b.type.replace(/_/g, ' ')),
  ]
    .join(' ')
    .toLowerCase();

  const roles = (Object.keys(ROLE_KEYWORDS) as SectionRole[]).filter((role) =>
    ROLE_KEYWORDS[role].some((keyword) => haystack.includes(keyword))
  );

  return roles.length ? roles : ['content'];
}
