import { NextRequest } from 'next/server';
import { z } from 'zod';

import { bearerToken, getUserFromToken } from '@/lib/billing/admin';
import { buildCompositionTemplate } from '@/lib/compose/template';
import { buildComposedTheme } from '@/lib/compose/theme';
import { loadComposition } from '@/lib/compose/store';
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
  if (sections?.length) {
    templateJson = buildCompositionTemplate(sections);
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
