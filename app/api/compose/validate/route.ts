import { NextRequest } from 'next/server';
import { z } from 'zod';

import { bearerToken, getUserFromToken } from '@/lib/billing/admin';
import { getAIProvider } from '@/lib/ai';
import { composedSectionSchema, sectionRoleSchema, storeBriefSchema } from '@/lib/ai/schema';
import { validateCompositionTemplate } from '@/lib/compose/validate-index';
import { loadDefinedColorSchemes, loadSectionManifests } from '@/lib/sections/manifests';
import type { CompositionFinding } from '@/lib/ai/schema';

export const runtime = 'nodejs';

/**
 * Check a composed home page before the merchant downloads it.
 *
 * Two layers with different authority:
 *   1. Deterministic rules (`lib/compose/validate-index.ts`) against each
 *      section's real `{% schema %}`. These BLOCK the export — they are
 *      mechanical facts, calibrated so the base theme's own shipped homepage
 *      produces zero findings.
 *   2. An AI review of copy coherence, section order, and leftover placeholder
 *      text. Advisory only, and skipped silently when the provider fails — a
 *      judgment layer must never stop a valid download.
 *
 * Always answers 200 with the findings as the payload; findings are the result,
 * not an HTTP failure. `/api/compose/export` re-runs layer 1 as the real gate,
 * because it is reachable without going through this route.
 */

const requestSchema = z.object({
  sections: z.array(composedSectionSchema).min(1).max(12),
  /** Brief and per-section labels drive the AI review; absent = rules only. */
  brief: storeBriefSchema.nullish(),
  preview: z
    .array(
      z.object({
        instanceId: z.string().max(80),
        displayName: z.string().max(120),
        role: sectionRoleSchema,
        copy: z
          .array(z.object({ label: z.string().max(120), value: z.string().max(2000) }))
          .max(40)
          .default([]),
      })
    )
    .max(12)
    .optional(),
});

export async function POST(req: NextRequest) {
  const parsed = requestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 }
    );
  }
  const { sections, brief, preview } = parsed.data;

  const user = await getUserFromToken(bearerToken(req));
  if (!user) {
    return Response.json({ error: 'Sign in to validate a composition.' }, { status: 401 });
  }

  // --- Layer 1: deterministic rules ---
  let errors: { instanceId: string; sectionType: string; message: string }[] = [];
  let warnings: { instanceId: string; sectionType: string; message: string }[] = [];
  try {
    const [manifests, schemes] = await Promise.all([
      loadSectionManifests(sections.map((s) => s.sectionType)),
      loadDefinedColorSchemes(),
    ]);
    const issues = validateCompositionTemplate(
      sections.map((s) => ({
        instanceId: s.instanceId,
        sectionType: s.sectionType,
        settings: s.settings,
        blocks: s.blocks,
      })),
      manifests,
      schemes
    );
    errors = issues
      .filter((i) => i.severity === 'error')
      .map(({ instanceId, sectionType, message }) => ({ instanceId, sectionType, message }));
    warnings = issues
      .filter((i) => i.severity === 'warning')
      .map(({ instanceId, sectionType, message }) => ({ instanceId, sectionType, message }));
  } catch (err) {
    // Reading the base theme failed — report it rather than implying the
    // composition is clean.
    return Response.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to read the base theme for validation.',
      },
      { status: 500 }
    );
  }

  // --- Layer 2: AI review (advisory) ---
  let review: CompositionFinding[] = [];
  let reviewSkipped = true;

  if (brief && preview?.length) {
    try {
      const provider = getAIProvider();
      const result = await provider.reviewComposition({
        brief,
        sections: preview.map((entry) => ({
          instanceId: entry.instanceId,
          displayName: entry.displayName,
          role: entry.role,
          copy: entry.copy,
        })),
        abortSignal: req.signal,
      });
      // Drop findings naming a section that isn't in this composition, so a
      // hallucinated id can't render as an unattributable warning.
      const known = new Set(sections.map((s) => s.instanceId));
      review = result.findings.map((finding: CompositionFinding) => ({
        ...finding,
        instanceId: finding.instanceId && known.has(finding.instanceId) ? finding.instanceId : null,
      }));
      reviewSkipped = false;
    } catch {
      // Intentionally swallowed: the review is advisory, and the rules above
      // already carry every blocking finding.
      review = [];
      reviewSkipped = true;
    }
  }

  return Response.json({ errors, warnings, review, reviewSkipped });
}
