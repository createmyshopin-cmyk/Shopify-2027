/**
 * Streaming protocol for the section-matching flow, mirroring `lib/ai/events.ts`.
 * Keep this module isomorphic — no server-only imports, no Node built-ins — so
 * `/api/compose` and the browser encode/decode identical shapes.
 *
 * The route responds with newline-delimited JSON: one event per line, emitted as
 * each section finishes so the structured preview fills in progressively.
 */

import type { StoreBrief } from '@/lib/ai/schema';
import type { SectionRole, StyleFamily } from '@/lib/sections/types';

/** Values a Shopify section/block setting can hold in a JSON template. */
export type SettingValue = string | number | boolean;

/** One block instance written into the section's `blocks` map. */
export interface ComposedBlock {
  /** Template-local block id, used in `block_order`. */
  id: string;
  type: string;
  settings: Record<string, SettingValue>;
}

/**
 * A generated image for one `image_picker` slot. The URL is ImageKit's
 * text-to-image endpoint, which is valid for PREVIEW only — Shopify's
 * `image_picker` requires a `shopify://shop_images/...` reference, so these URLs
 * are deliberately NOT written into the exported template.
 */
export interface ComposedImage {
  /** The `image_picker` setting id. */
  settingId: string;
  /** Block instance id when the slot lives inside a block, else null. */
  blockId: string | null;
  label: string;
  prompt: string;
  url: string;
}

/** One copy field surfaced in the structured preview (label + rendered text). */
export interface PreviewField {
  label: string;
  value: string;
}

/** A fully composed section: template-ready settings plus preview-only extras. */
export interface ComposedSection {
  /** Instance id used as the key in `sections` and the entry in `order`. */
  instanceId: string;
  /** The base-theme section file name, e.g. `editorial-hero`. */
  sectionType: string;
  displayName: string;
  role: SectionRole;
  styleFamily: StyleFamily;
  /** Cosine similarity of the match that selected this section. */
  similarity: number;
  settings: Record<string, SettingValue>;
  blocks: ComposedBlock[];
  /** Preview-only generated images (never exported — see {@link ComposedImage}). */
  images: ComposedImage[];
  /** Flattened copy for the preview, so the client needs no schema knowledge. */
  preview: PreviewField[];
  /** Set when the section renders live products/collections the store may lack. */
  needsShopifyData: boolean;
}

/** A matched section before its content is generated — shown while filling. */
export interface PlannedSlot {
  instanceId: string;
  sectionType: string;
  displayName: string;
  role: SectionRole;
  styleFamily: StyleFamily;
  similarity: number;
}

export type ComposeStreamEvent =
  /** Human-readable progress line (matching, filling, generating images…). */
  | { type: 'status'; message: string }
  /** The brief extracted from the prompt. */
  | { type: 'brief'; brief: StoreBrief }
  /** The locked family and the ordered slots that were matched. */
  | { type: 'plan'; styleFamily: StyleFamily; slots: PlannedSlot[] }
  /** One section finished filling — the client replaces its slot placeholder. */
  | { type: 'section'; index: number; section: ComposedSection }
  /** Every section is done; carries the ready-to-ship `templates/index.json`. */
  | { type: 'composition'; styleFamily: StyleFamily; templateJson: string }
  /** A single slot failed; composition continues without it. */
  | { type: 'section_error'; instanceId: string; message: string }
  /** Terminal error for the request. */
  | { type: 'error'; message: string }
  /** No more events follow. */
  | { type: 'done' };

/** Encode one event as a single NDJSON line (including the trailing newline). */
export function encodeComposeEvent(event: ComposeStreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/**
 * Stateful NDJSON line splitter. Feed it decoded text chunks; it returns the
 * complete events parsed so far and buffers any partial trailing line.
 */
export function createComposeEventParser() {
  let buffer = '';
  return {
    push(chunk: string): ComposeStreamEvent[] {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      const events: ComposeStreamEvent[] = [];
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          events.push(JSON.parse(trimmed) as ComposeStreamEvent);
        } catch {
          // Ignore malformed lines rather than breaking the whole stream.
        }
      }
      return events;
    },
  };
}
