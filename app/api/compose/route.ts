import { NextRequest } from 'next/server';
import { getAIProvider } from '@/lib/ai';
import { composeRequestSchema } from '@/lib/ai/schema';
import { bearerToken, getUserFromToken } from '@/lib/billing/admin';
import { countIndexedSections } from '@/lib/sections/library';
import { encodeComposeEvent, type ComposeStreamEvent, type ComposedSection } from '@/lib/compose/events';
import { planSections } from '@/lib/compose/plan';
import { fillSection } from '@/lib/compose/fill';
import { buildCompositionTemplate } from '@/lib/compose/template';
import { saveComposition } from '@/lib/compose/store';

export const runtime = 'nodejs';

/**
 * Prompt → composed Horizon Pro home page (NDJSON stream).
 *
 * The pipeline is: extract a brief, lock a style family, embed one query per
 * page role, vector-match the section library, then fill each matched section
 * against its own real `{% schema %}`. Section selection is entirely
 * deterministic — the model writes copy, it does not choose sections — so the
 * emitted `templates/index.json` can only reference sections that exist.
 *
 * Filling runs through a small worker pool because it is the slow step (one
 * model call per section); a single slot failing is reported and skipped rather
 * than killing the whole composition.
 */

/** Concurrent section fills. Balances wall-clock against provider rate limits. */
const CONCURRENCY = 3;

export async function POST(req: NextRequest) {
  const parsed = composeRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const { prompt, projectId, sectionCount } = parsed.data;

  // Composition writes with the admin key, so the caller must be authenticated
  // here — the database session that RLS would otherwise rely on isn't present.
  const user = await getUserFromToken(bearerToken(req));
  if (!user) {
    return Response.json({ error: 'Sign in to compose a store.' }, { status: 401 });
  }

  let provider;
  try {
    provider = getAIProvider();
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'AI provider unavailable.' },
      { status: 500 }
    );
  }

  const encoder = new TextEncoder();
  const abort = req.signal;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ComposeStreamEvent) =>
        controller.enqueue(encoder.encode(encodeComposeEvent(event)));

      try {
        if ((await countIndexedSections()) === 0) {
          send({
            type: 'error',
            message:
              'The section library is empty. Apply migrations/20260727120000_theme-sections.sql ' +
              'and run `npx tsx scripts/index-sections.mts` (see docs/section-matching-setup.md).',
          });
          return;
        }

        send({ type: 'status', message: 'Reading your prompt…' });
        const brief = await provider.extractBrief({ prompt, abortSignal: abort });
        send({ type: 'brief', brief });

        send({ type: 'status', message: `Matching ${brief.industry} sections…` });
        const plan = await planSections({
          provider,
          brief,
          count: sectionCount,
          abortSignal: abort,
        });

        if (plan.sections.length === 0) {
          send({ type: 'error', message: 'No sections matched this prompt. Try describing the store differently.' });
          return;
        }

        send({
          type: 'plan',
          styleFamily: plan.styleFamily,
          slots: plan.sections.map((planned) => ({
            instanceId: planned.instanceId,
            sectionType: planned.match.sectionType,
            displayName: planned.match.displayName,
            role: planned.role,
            styleFamily: planned.match.styleFamily,
            similarity: planned.match.similarity,
          })),
        });

        send({ type: 'status', message: `Writing copy for ${plan.sections.length} sections…` });

        // Results are collected by index so the template keeps the planned page
        // order regardless of which worker finishes first.
        const filled = new Array<ComposedSection | null>(plan.sections.length).fill(null);
        let cursor = 0;

        const worker = async () => {
          while (cursor < plan.sections.length && !abort.aborted) {
            const index = cursor++;
            const planned = plan.sections[index];
            try {
              const section = await fillSection({
                provider,
                brief,
                planned,
                abortSignal: abort,
              });
              filled[index] = section;
              send({ type: 'section', index, section });
            } catch (err) {
              send({
                type: 'section_error',
                instanceId: planned.instanceId,
                message: err instanceof Error ? err.message : 'Section generation failed.',
              });
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(CONCURRENCY, plan.sections.length) }, worker)
        );
        if (abort.aborted) return;

        const sections = filled.filter((s): s is ComposedSection => s !== null);
        if (sections.length === 0) {
          send({ type: 'error', message: 'Every section failed to generate. Please try again.' });
          return;
        }

        const templateJson = buildCompositionTemplate(sections);
        send({ type: 'composition', styleFamily: plan.styleFamily, templateJson });

        if (projectId) {
          try {
            await saveComposition({
              projectId,
              userId: user.id,
              prompt,
              brief,
              styleFamily: plan.styleFamily,
              sections,
              templateJson,
            });
          } catch (err) {
            // The composition is already streamed — a save failure degrades to
            // "not persisted", never to a lost result.
            send({
              type: 'status',
              message: `Composed, but not saved: ${err instanceof Error ? err.message : 'save failed.'}`,
            });
          }
        }

        send({ type: 'done' });
      } catch (err) {
        if (!abort.aborted) {
          send({ type: 'error', message: err instanceof Error ? err.message : 'Composition failed.' });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  });
}
