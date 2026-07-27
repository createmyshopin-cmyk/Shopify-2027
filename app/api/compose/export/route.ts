import { NextRequest } from 'next/server';
import { z } from 'zod';

import { bearerToken, getUserFromToken } from '@/lib/billing/admin';
import { buildCompositionTemplate, parseCompositionTemplate } from '@/lib/compose/template';
import { buildComposedTheme } from '@/lib/compose/theme';
import { loadComposition } from '@/lib/compose/store';
import { validateCompositionTemplate } from '@/lib/compose/validate-index';
import { loadDefinedColorSchemes, loadSectionManifests } from '@/lib/sections/manifests';
import { composedSectionSchema } from '@/lib/ai/schema';
import { slugify } from '@/lib/shopify/liquid';
import { validateTheme } from '@/lib/shopify/validate';
import { createZip } from '@/lib/shopify/zip';

export const runtime = 'nodejs';

/**
 * Download a composed home page as an uploadable Shopify theme ZIP.
 *
 * Unlike the HTML export (`lib/shopify/export.ts`), this runs on the server: the
 * ZIP is the whole Horizon Pro theme read off disk, which the browser cannot
 * reach. The response is the archive itself, so there is no storage round trip.
 *
 * Two ways to name the composition — a saved `projectId`, or the sections the
 * client already has in memory from `/api/compose`, so an unsaved preview can
 * still be exported.
 */

const requestSchema = z
  .object({
    brandName: z.string().min(1).max(60).default('Storefront'),
    /** Export a composition already persisted against this project. */
    projectId: z.string().uuid().nullish(),
    /** Or export the sections the client is currently previewing. */
    sections: z.array(composedSectionSchema).min(1).max(12).optional(),
  })
  .refine((value) => Boolean(value.projectId) || Boolean(value.sections), {
    message: 'Provide either a projectId or the composed sections.',
  });

export async function POST(req: NextRequest) {
  const parsed = requestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 }
    );
  }
  const { brandName, projectId, sections } = parsed.data;

  const user = await getUserFromToken(bearerToken(req));
  if (!user) {
    return Response.json({ error: 'Sign in to export a theme.' }, { status: 401 });
  }

  let templateJson: string;
  let templatableSections: ReturnType<typeof parseCompositionTemplate>;
  if (sections?.length) {
    templateJson = buildCompositionTemplate(sections);
    templatableSections = sections.map((s) => ({
      instanceId: s.instanceId,
      sectionType: s.sectionType,
      settings: s.settings,
      blocks: s.blocks,
    }));
  } else {
    // `loadComposition` scopes by user id, so a foreign project reads as absent.
    const stored = await loadComposition(projectId!, user.id);
    if (!stored) {
      return Response.json(
        { error: 'No composition found for this project. Compose a home page first.' },
        { status: 404 }
      );
    }
    templateJson = stored.templateJson;
    // A stored composition may predate the current base theme, so it is checked
    // on the same footing as a client payload.
    templatableSections = parseCompositionTemplate(templateJson);
    if (!templatableSections) {
      return Response.json(
        { error: 'The stored composition is not a valid theme template. Compose the page again.' },
        { status: 422 }
      );
    }
  }

  // The real gate. `/api/compose/validate` runs the same rules for the panel's
  // feedback, but this route is reachable without it — and the client `sections`
  // payload bypasses the schema checks `lib/compose/fill.ts` applies during
  // generation, so the template has to be re-checked here.
  try {
    const [manifests, schemes] = await Promise.all([
      loadSectionManifests(templatableSections.map((s) => s.sectionType)),
      loadDefinedColorSchemes(),
    ]);
    const schemaIssues = validateCompositionTemplate(templatableSections, manifests, schemes)
      // Warnings (e.g. missing spacing) degrade the page without breaking it.
      .filter((issue) => issue.severity === 'error');

    if (schemaIssues.length > 0) {
      const detail = schemaIssues
        .slice(0, 3)
        .map((issue) => `${issue.sectionType}: ${issue.message}`)
        .join('; ');
      // 422, not 500: the composition is invalid, the server is fine.
      return Response.json(
        { error: `Composition validation failed (${schemaIssues.length}). ${detail}` },
        { status: 422 }
      );
    }
  } catch (err) {
    return Response.json(
      {
        error:
          err instanceof Error ? err.message : 'Failed to read the base theme for validation.',
      },
      { status: 500 }
    );
  }

  let build;
  try {
    build = await buildComposedTheme({ brandName, templateJson });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to read the base theme.' },
      { status: 500 }
    );
  }

  // Catches a composition referencing a section the base theme does not have.
  const issues = validateTheme(build);
  if (issues.length > 0) {
    const detail = issues
      .slice(0, 3)
      .map((issue) => `${issue.file}: ${issue.message}`)
      .join('; ');
    return Response.json(
      { error: `Theme validation failed (${issues.length}). ${detail}` },
      { status: 500 }
    );
  }

  const bytes = createZip(build.files);
  const fileName = `${slugify(brandName, 'storefront')}-horizon-theme.zip`;

  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'no-store',
    },
  });
}
