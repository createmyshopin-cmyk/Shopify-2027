/**
 * Offline indexer for the Horizon Pro section library.
 *
 * Parses every homepage-eligible section in `base theme/sections/`, embeds its
 * corpus with the configured embedding model, and upserts the result into
 * `theme_sections`. Run it once after the migration, and again whenever the
 * base theme or the corpus builder changes.
 *
 *   npx tsx scripts/index-sections.ts --dry-run   # parse + report, no network
 *   npx tsx scripts/index-sections.ts             # parse, embed, upsert
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { createAdminClient } from '@insforge/sdk';

import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, BASE_THEME_VERSION } from '../lib/sections/config';
import { scanSections } from '../lib/sections/scan';
import type { ParsedSection } from '../lib/sections/types';

/** Same hand-rolled loader as scripts/create-user.mjs — the repo has no dotenv. */
function loadEnvLocal(): Record<string, string> {
  const path = resolve(process.cwd(), '.env.local');
  const env: Record<string, string> = {};
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return env;
  }
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    env[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return env;
}

const env = { ...loadEnvLocal(), ...process.env } as Record<string, string>;
const dryRun = process.argv.includes('--dry-run');

/** Embeddings are batched — one HTTP round trip per EMBED_BATCH sections. */
const EMBED_BATCH = 32;

async function embedBatch(texts: string[], apiKey: string): Promise<number[][]> {
  const response = await fetch('https://openrouter.ai/api/v1/embeddings', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: EMBEDDING_MODEL, input: texts }),
  });

  if (!response.ok) {
    throw new Error(
      `Embeddings request failed (${response.status}): ${await response.text()}`
    );
  }

  const payload = (await response.json()) as {
    data?: { embedding: number[]; index: number }[];
  };
  if (!payload.data || payload.data.length !== texts.length) {
    throw new Error(
      `Expected ${texts.length} embeddings, got ${payload.data?.length ?? 0}`
    );
  }

  // The API may return results out of order; `index` is authoritative.
  const ordered: number[][] = new Array(texts.length);
  for (const item of payload.data) ordered[item.index] = item.embedding;

  for (const [i, vector] of ordered.entries()) {
    if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Embedding ${i} has ${vector?.length ?? 0} dimensions, expected ${EMBEDDING_DIMENSIONS}. ` +
          `Is OPENROUTER_EMBEDDING_MODEL=${EMBEDDING_MODEL} a ${EMBEDDING_DIMENSIONS}-dim model?`
      );
    }
  }

  return ordered;
}

function rowFor(section: ParsedSection, embedding: number[]) {
  return {
    section_type: section.sectionType,
    display_name: section.displayName,
    style_family: section.styleFamily,
    roles: section.roles,
    corpus: section.corpus,
    schema_json: section.manifest,
    image_slots: section.imageSlots,
    max_blocks: section.maxBlocks ?? null,
    needs_shopify_data: section.needsShopifyData,
    embedding,
    embedding_model: EMBEDDING_MODEL,
    theme_version: BASE_THEME_VERSION,
  };
}

function reportSummary(sections: ParsedSection[], skipped: { sectionType: string; reason: string }[]) {
  const byFamily = new Map<string, number>();
  const byRole = new Map<string, number>();
  for (const section of sections) {
    byFamily.set(section.styleFamily, (byFamily.get(section.styleFamily) ?? 0) + 1);
    for (const role of section.roles) byRole.set(role, (byRole.get(role) ?? 0) + 1);
  }

  const sortDesc = (m: Map<string, number>) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join('  ');

  console.log(`\nIndexed:  ${sections.length} sections`);
  console.log(`Skipped:  ${skipped.length}`);
  console.log(`Families: ${sortDesc(byFamily)}`);
  console.log(`Roles:    ${sortDesc(byRole)}`);

  const noImages = sections.filter((s) => s.imageSlots.length === 0).length;
  const noPresets = sections.filter((s) => s.manifest.presets.length === 0).length;
  console.log(`Without image slots: ${noImages}   Without presets: ${noPresets}`);
}

async function main() {
  const { sections, skipped } = await scanSections(process.cwd());

  if (!sections.length) {
    console.error('No sections parsed. Is `base theme/sections/` present?');
    process.exit(1);
  }

  reportSummary(sections, skipped);

  if (dryRun) {
    console.log('\n--- skipped ---');
    for (const item of skipped) console.log(`  ${item.sectionType}: ${item.reason}`);
    const sample = sections.find((s) => s.sectionType === 'editorial-hero') ?? sections[0];
    console.log(`\n--- sample: ${sample.sectionType} ---`);
    console.log(`roles: ${sample.roles.join(', ')}   family: ${sample.styleFamily}`);
    console.log(`settings: ${sample.manifest.settings.length}   blocks: ${sample.manifest.blocks.length}   maxBlocks: ${sample.maxBlocks ?? '-'}`);
    console.log(`image slots: ${sample.imageSlots.map((s) => s.id).join(', ') || '(none)'}`);
    console.log(`\ncorpus:\n${sample.corpus}`);
    console.log('\nDry run — nothing written.');
    return;
  }

  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.error('OPENROUTER_API_KEY is not set (needed to generate embeddings).');
    process.exit(1);
  }

  const baseUrl = env.NEXT_PUBLIC_INSFORGE_URL || env.INSFORGE_URL;
  const adminKey = env.INSFORGE_ADMIN_KEY;
  if (!baseUrl || !adminKey) {
    console.error('Missing NEXT_PUBLIC_INSFORGE_URL or INSFORGE_ADMIN_KEY in .env.local');
    process.exit(1);
  }

  const client = createAdminClient({ baseUrl, apiKey: adminKey });

  // Replace the whole library in one shot: the section set is derived purely
  // from disk, so a stale row for a deleted section should not survive.
  const { error: clearError } = await client
    .database.from('theme_sections')
    .delete()
    .neq('section_type', '');
  if (clearError) {
    console.error('Failed to clear theme_sections:', clearError.message ?? clearError);
    process.exit(1);
  }

  let written = 0;
  for (let i = 0; i < sections.length; i += EMBED_BATCH) {
    const batch = sections.slice(i, i + EMBED_BATCH);
    const embeddings = await embedBatch(
      batch.map((s) => s.corpus),
      apiKey
    );
    const rows = batch.map((section, idx) => rowFor(section, embeddings[idx]));

    const { error } = await client.database.from('theme_sections').insert(rows);
    if (error) {
      console.error('Insert failed:', error.message ?? error);
      process.exit(1);
    }

    written += rows.length;
    console.log(`  embedded + inserted ${written}/${sections.length}`);
  }

  console.log(`\nDone. ${written} sections indexed with ${EMBEDDING_MODEL}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
