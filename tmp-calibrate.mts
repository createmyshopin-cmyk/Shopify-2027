import { readFile } from 'node:fs/promises';
import { parseSectionSchema } from './lib/sections/parse-schema';
import { schemaLocalePath, baseThemePath } from './lib/sections/config';

const cwd = process.cwd();
const locale = JSON.parse(await readFile(schemaLocalePath(cwd), 'utf8')) as Record<string, unknown>;

const raw = await readFile(baseThemePath(cwd, 'templates', 'index.json'), 'utf8');
const tpl = JSON.parse(raw.replace(/^﻿?[^{]*/, '')) as {
  sections: Record<string, { type: string; settings?: Record<string, unknown>; blocks?: Record<string, { type: string; settings?: Record<string, unknown> }> }>;
  order: string[];
};

const TEXTUAL = new Set(['text', 'textarea', 'richtext', 'inline_richtext', 'html', 'liquid', 'url', 'article', 'page', 'blog', 'product', 'collection', 'collection_list', 'product_list', 'image_picker', 'video', 'video_url', 'font_picker', 'color', 'color_background', 'link_list', 'metaobject', 'metaobject_list', 'text_alignment']);

for (const id of tpl.order) {
  const s = tpl.sections[id];
  const liquid = await readFile(baseThemePath(cwd, 'sections', `${s.type}.liquid`), 'utf8').catch(() => null);
  if (!liquid) { console.log(`MISSING FILE ${s.type}`); continue; }
  let m;
  try { m = parseSectionSchema(liquid, locale); } catch (e) { console.log(`PARSE FAIL ${s.type}: ${(e as Error).message}`); continue; }
  if (!m) { console.log(`NO SCHEMA ${s.type}`); continue; }

  const byId = new Map(m.settings.map((d) => [d.id, d]));
  const declaresPadStart = byId.has('padding-block-start');
  const hasPadStart = 'padding-block-start' in (s.settings ?? {});

  const unknown: string[] = [];
  const typeMismatch: string[] = [];
  const optionOff: string[] = [];
  const rangeOff: string[] = [];
  const imagePickerVals: string[] = [];
  const csVals: string[] = [];

  for (const [k, v] of Object.entries(s.settings ?? {})) {
    const d = byId.get(k);
    if (!d) { unknown.push(k); continue; }
    if (d.type === 'image_picker') imagePickerVals.push(`${k}=${JSON.stringify(v)}`);
    if (d.type === 'color_scheme') csVals.push(`${k}=${JSON.stringify(v)}`);
    if (d.type === 'checkbox' && typeof v !== 'boolean') typeMismatch.push(`${k}:checkbox=${JSON.stringify(v)}`);
    if ((d.type === 'range' || d.type === 'number') && typeof v !== 'number') typeMismatch.push(`${k}:${d.type}=${JSON.stringify(v)}`);
    if ((d.type === 'text' || d.type === 'textarea') && typeof v === 'string' && /<[a-z][^>]*>/i.test(v)) typeMismatch.push(`${k}:${d.type}=HTML`);
    if ((d.type === 'select' || d.type === 'radio') && d.options?.length && typeof v === 'string' && !d.options.includes(v)) optionOff.push(`${k}=${JSON.stringify(v)} opts=${d.options.join('|')}`);
    if (d.type === 'range' && typeof v === 'number') {
      if (typeof d.min === 'number' && v < d.min) rangeOff.push(`${k}=${v}<${d.min}`);
      if (typeof d.max === 'number' && v > d.max) rangeOff.push(`${k}=${v}>${d.max}`);
    }
  }

  const blockIssues: string[] = [];
  const defsByType = new Map(m.blocks.map((b) => [b.type, b]));
  const blockEntries = Object.entries(s.blocks ?? {});
  const counts = new Map<string, number>();
  for (const [bid, b] of blockEntries) {
    const bd = defsByType.get(b.type);
    if (!bd) { blockIssues.push(`undeclared block type ${b.type}`); continue; }
    counts.set(b.type, (counts.get(b.type) ?? 0) + 1);
    const bById = new Map(bd.settings.map((d) => [d.id, d]));
    for (const k of Object.keys(b.settings ?? {})) if (!bById.has(k)) blockIssues.push(`block ${bid} unknown setting ${k}`);
  }
  if (m.maxBlocks !== undefined && blockEntries.length > m.maxBlocks) blockIssues.push(`blocks ${blockEntries.length} > max_blocks ${m.maxBlocks}`);
  for (const [t, c] of counts) { const lim = defsByType.get(t)?.limit; if (lim !== undefined && c > lim) blockIssues.push(`block ${t} count ${c} > limit ${lim}`); }

  const out: string[] = [];
  if (unknown.length) out.push(`  UNKNOWN SETTINGS: ${unknown.join(', ')}`);
  if (typeMismatch.length) out.push(`  TYPE MISMATCH: ${typeMismatch.join(', ')}`);
  if (optionOff.length) out.push(`  OPTION OFF-LIST: ${optionOff.join(', ')}`);
  if (rangeOff.length) out.push(`  RANGE OFF: ${rangeOff.join(', ')}`);
  if (declaresPadStart && !hasPadStart) out.push(`  MISSING padding-block-start (declared)`);
  if (imagePickerVals.length) out.push(`  IMAGE_PICKER: ${imagePickerVals.join(', ')}`);
  if (csVals.length) out.push(`  COLOR_SCHEME: ${csVals.join(', ')}`);
  if (blockIssues.length) out.push(`  BLOCKS: ${blockIssues.join(', ')}`);
  console.log(`=== ${s.type}  (declaresPad=${declaresPadStart})`);
  if (out.length) console.log(out.join('\n'));
}
