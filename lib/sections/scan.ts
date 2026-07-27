/**
 * Read `base theme/sections/*.liquid` off disk and turn every homepage-eligible
 * section into a `ParsedSection` ready for embedding.
 *
 * Filesystem-bound, so this runs in the offline indexer — not in a request.
 */

import { readdir, readFile } from 'node:fs/promises';

import { isExcludedSection, needsShopifyData, rolesOf, styleFamilyOf } from './classify';
import { schemaLocalePath, sectionsDir } from './config';
import { buildCorpus } from './corpus';
import { collectImageSlots, parseSectionSchema } from './parse-schema';
import type { ParsedSection } from './types';

export interface ScanResult {
  sections: ParsedSection[];
  /** Sections read but deliberately not indexed, with the reason. */
  skipped: { sectionType: string; reason: string }[];
}

/**
 * Parse the whole section directory. Malformed schema JSON is reported as a
 * skip rather than thrown, so one bad file can't block the entire index.
 */
export async function scanSections(cwd: string): Promise<ScanResult> {
  const dir = sectionsDir(cwd);
  const locale = JSON.parse(await readFile(schemaLocalePath(cwd), 'utf8')) as Record<
    string,
    unknown
  >;

  const entries = (await readdir(dir)).filter((name) => name.endsWith('.liquid')).sort();

  const sections: ParsedSection[] = [];
  const skipped: ScanResult['skipped'] = [];

  for (const entry of entries) {
    const sectionType = entry.replace(/\.liquid$/, '');

    if (isExcludedSection(sectionType)) {
      skipped.push({ sectionType, reason: 'template-bound or utility section' });
      continue;
    }

    const liquid = await readFile(`${dir}/${entry}`, 'utf8');

    let manifest;
    try {
      manifest = parseSectionSchema(liquid, locale);
    } catch (error) {
      skipped.push({
        sectionType,
        reason: `schema JSON parse failed: ${(error as Error).message}`,
      });
      continue;
    }

    if (!manifest) {
      skipped.push({ sectionType, reason: 'no {% schema %} block' });
      continue;
    }

    // Nested `@theme`/`@app` blocks need recursive block emission the composer
    // doesn't do yet; indexing them would surface unfillable sections.
    if (manifest.nestedBlocks) {
      skipped.push({ sectionType, reason: 'nested theme blocks (not yet supported)' });
      continue;
    }

    const styleFamily = styleFamilyOf(sectionType);
    const roles = rolesOf(sectionType, manifest);

    sections.push({
      sectionType,
      displayName: manifest.name,
      styleFamily,
      roles,
      manifest,
      imageSlots: collectImageSlots(manifest),
      maxBlocks: manifest.maxBlocks,
      needsShopifyData: needsShopifyData(liquid),
      corpus: buildCorpus({
        sectionType,
        displayName: manifest.name,
        styleFamily,
        roles,
        manifest,
      }),
    });
  }

  return { sections, skipped };
}
