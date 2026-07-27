'use client';

/**
 * Prompt → composed Horizon Pro home page.
 *
 * Drives `/api/compose`, which streams NDJSON: a brief, then the matched slot
 * plan, then one event per filled section. The panel renders each stage as it
 * arrives so the page assembles in front of the user rather than appearing all
 * at once at the end.
 *
 * This is the second generation mode — it does not touch the existing HTML
 * builder in `components/editor/`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Copy, Download, Info, Loader2, Sparkles, Square } from 'lucide-react';
import { insforge } from '@/lib/insforge';
import { createComposeEventParser } from '@/lib/compose/events';
import type { ComposedSection, PlannedSlot } from '@/lib/compose/events';
import { composedImageNotice } from '@/lib/compose/template';
import type { StoreBrief } from '@/lib/ai/schema';
import type { StyleFamily } from '@/lib/sections/types';
import SectionPreviewList, { type PreviewSlot } from './SectionPreviewList';

interface ComposePanelProps {
  /** Persists the composition against a project when provided. */
  projectId?: string | null;
  /** Pre-fills the prompt box (does not auto-submit). */
  initialPrompt?: string;
  /** How many sections to compose. Matches the route's default. */
  sectionCount?: number;
}

/** A deterministic finding from `/api/compose/validate`. */
interface RuleFinding {
  instanceId: string;
  sectionType: string;
  message: string;
}

/**
 * The validation result. `errors` block the download because they are mechanical
 * facts about the theme's schemas; `review` never does, because it is a model's
 * judgment and a false positive must not trap the user.
 */
interface ValidationResult {
  errors: RuleFinding[];
  warnings: RuleFinding[];
  review: { severity: 'warning' | 'note'; instanceId?: string | null; message: string }[];
  /** True when the AI layer could not run — stated rather than shown as "clean". */
  reviewSkipped: boolean;
}

interface ComposeState {
  status: string;
  brief: StoreBrief | null;
  styleFamily: StyleFamily | null;
  slots: PreviewSlot[];
  templateJson: string | null;
  error: string | null;
  validation: ValidationResult | null;
}

const EMPTY: ComposeState = {
  status: '',
  brief: null,
  styleFamily: null,
  slots: [],
  templateJson: null,
  error: null,
  validation: null,
};

const EXAMPLES = [
  'Modern skincare brand for sensitive skin, clean and minimal',
  'Specialty coffee roaster with a warm editorial feel',
  'Playful pastel stationery shop for students',
];

export default function ComposePanel({
  projectId = null,
  initialPrompt = '',
  sectionCount = 8,
}: ComposePanelProps) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [isComposing, setIsComposing] = useState(false);
  const [state, setState] = useState<ComposeState>(EMPTY);
  const [copied, setCopied] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const compose = useCallback(async () => {
    const text = prompt.trim();
    if (!text || abortRef.current) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setIsComposing(true);
    setCopied(false);
    setExportError(null);
    setState({ ...EMPTY, status: 'Starting…' });

    try {
      // `/api/compose` writes with the admin key, so it authenticates the caller
      // from this bearer token rather than a database session.
      const token = await insforge.getHttpClient().getValidAccessToken();
      const res = await fetch('/api/compose', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ prompt: text, projectId, sectionCount }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const payload = await res.json().catch(() => null);
        throw new Error(payload?.error ?? `Request failed (${res.status}).`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = createComposeEventParser();

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const event of parser.push(decoder.decode(value, { stream: true }))) {
          switch (event.type) {
            case 'status':
              setState((prev) => ({ ...prev, status: event.message }));
              break;
            case 'brief':
              setState((prev) => ({ ...prev, brief: event.brief }));
              break;
            case 'plan':
              setState((prev) => ({
                ...prev,
                styleFamily: event.styleFamily,
                slots: event.slots.map((slot: PlannedSlot) => ({
                  slot,
                  section: null,
                  error: null,
                })),
              }));
              break;
            case 'section':
              setState((prev) => ({
                ...prev,
                slots: prev.slots.map((entry) =>
                  entry.slot.instanceId === event.section.instanceId
                    ? { ...entry, section: event.section, error: null }
                    : entry
                ),
              }));
              break;
            case 'section_error':
              setState((prev) => ({
                ...prev,
                slots: prev.slots.map((entry) =>
                  entry.slot.instanceId === event.instanceId
                    ? { ...entry, error: event.message }
                    : entry
                ),
              }));
              break;
            case 'composition':
              setState((prev) => ({
                ...prev,
                templateJson: event.templateJson,
                styleFamily: event.styleFamily,
                status: '',
              }));
              break;
            case 'error':
              setState((prev) => ({ ...prev, error: event.message, status: '' }));
              break;
            case 'done':
              setState((prev) => ({ ...prev, status: '' }));
              break;
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setState((prev) => ({
          ...prev,
          error: err instanceof Error ? err.message : 'Composition failed.',
          status: '',
        }));
      }
    } finally {
      abortRef.current = null;
      setIsComposing(false);
    }
  }, [prompt, projectId, sectionCount]);

  /**
   * Check the finished composition against the base theme's real section schemas.
   *
   * Runs once the composition arrives, so a problem surfaces before the user
   * clicks download rather than as a failed export. The preview copy is sent
   * alongside the sections to feed the AI review; a network failure here leaves
   * `validation` null, which renders as nothing — the export route still gates.
   */
  const validateComposition = useCallback(
    async (sections: ComposedSection[], brief: StoreBrief | null) => {
      if (sections.length === 0) return;
      setIsValidating(true);
      try {
        const token = await insforge.getHttpClient().getValidAccessToken();
        const res = await fetch('/api/compose/validate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            sections: sections.map((section) => ({
              instanceId: section.instanceId,
              sectionType: section.sectionType,
              settings: section.settings,
              blocks: section.blocks,
            })),
            brief,
            preview: sections.map((section) => ({
              instanceId: section.instanceId,
              displayName: section.displayName,
              role: section.role,
              copy: section.preview,
            })),
          }),
        });
        if (!res.ok) return;
        const payload = (await res.json()) as ValidationResult;
        setState((prev) => ({ ...prev, validation: payload }));
      } catch {
        // Advisory feedback — a failure here must not disturb the composition.
      } finally {
        setIsValidating(false);
      }
    },
    []
  );

  // The composition is complete once the template arrives. Keyed on
  // `templateJson` so it fires exactly once per composition, after every section
  // has landed in state.
  useEffect(() => {
    if (!state.templateJson) return;
    const sections = state.slots
      .map((entry) => entry.section)
      .filter((section): section is ComposedSection => section !== null);
    void validateComposition(sections, state.brief);
    // `slots`/`brief` are settled by the time the template arrives; re-running on
    // their identity would fire a second, redundant request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.templateJson, validateComposition]);

  function stop() {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsComposing(false);
    setState((prev) => ({ ...prev, status: '' }));
  }

  async function copyTemplate() {
    if (!state.templateJson) return;
    try {
      await navigator.clipboard.writeText(state.templateJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access can be denied; the JSON is still shown below.
    }
  }

  const composed = state.slots
    .map((entry) => entry.section)
    .filter((section): section is ComposedSection => section !== null);
  const imageNotice = composedImageNotice(composed);
  const blockingErrors = state.validation?.errors ?? [];
  const ruleWarnings = state.validation?.warnings ?? [];
  const reviewFindings = state.validation?.review ?? [];
  /** `instanceId` → the section's Theme Editor name, for labelling findings. */
  const sectionNames = new Map(
    state.slots.map((entry) => [entry.slot.instanceId, entry.slot.displayName])
  );

  /**
   * Download the whole Horizon Pro theme with the composed `templates/index.json`
   * written in. Built server-side — the base theme's 608 files live on disk, out
   * of the browser's reach — so the response is the ZIP itself.
   *
   * The export route re-runs the deterministic rules itself, so this is not the
   * only gate — the disabled button is a courtesy, not the enforcement.
   */
  async function downloadTheme() {
    if (composed.length === 0 || isExporting) return;
    setIsExporting(true);
    setExportError(null);

    try {
      const token = await insforge.getHttpClient().getValidAccessToken();
      const res = await fetch('/api/compose/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          brandName: state.brief?.brandName ?? 'Storefront',
          projectId,
          // Send the previewed sections so an unsaved composition still exports.
          sections: composed.map((section) => ({
            instanceId: section.instanceId,
            sectionType: section.sectionType,
            settings: section.settings,
            blocks: section.blocks,
          })),
        }),
      });

      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        throw new Error(payload?.error ?? `Export failed (${res.status}).`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${slugifyBrand(state.brief?.brandName)}-horizon-theme.zip`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-6">
      <header>
        <h1 className="text-[28px] font-bold leading-tight text-[#111827]">
          Compose from the base theme
        </h1>
        <p className="mt-1 text-sm leading-6 text-[#6b7280]">
          Describe your store. We match your prompt against the Horizon Pro section library, lock a
          style family, and write copy straight into each section&apos;s real settings.
        </p>
      </header>

      <div className="rounded-2xl border border-[#e8e2de] bg-white p-3 shadow-[0_10px_24px_rgba(31,41,55,0.05)]">
        <textarea
          aria-label="Describe your store"
          placeholder="A modern skincare brand for sensitive skin…"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void compose();
            }
          }}
          disabled={isComposing}
          className="w-full resize-none border-0 bg-transparent px-1 py-1 text-sm leading-6 text-[#111827] outline-none placeholder:text-[#9aa2af] disabled:opacity-60"
        />
        <div className="flex items-center justify-between pt-1">
          <span className="pl-1 text-[11px] text-[#9aa2af]">{sectionCount} sections</span>
          {isComposing ? (
            <button
              onClick={stop}
              className="flex h-9 items-center gap-2 rounded-lg border border-[#e8e2de] px-3 text-xs font-medium text-[#4b5563] transition hover:bg-[#fff8f5]"
            >
              <Square size={12} strokeWidth={2.4} fill="currentColor" />
              Stop
            </button>
          ) : (
            <button
              aria-label="Compose the home page"
              onClick={() => void compose()}
              disabled={!prompt.trim()}
              className="grid h-9 w-9 place-items-center rounded-lg bg-[#ff6747] text-white shadow-[0_10px_18px_rgba(255,103,71,0.22)] transition hover:bg-[#f85b3a] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowUp size={18} strokeWidth={2.2} />
            </button>
          )}
        </div>
      </div>

      {state.slots.length === 0 && !isComposing && !state.error && (
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              onClick={() => setPrompt(example)}
              className="rounded-full border border-[#eee7e3] bg-white px-3 py-1.5 text-xs text-[#6b7280] transition hover:border-[#ffd0c3] hover:text-[#111827]"
            >
              {example}
            </button>
          ))}
        </div>
      )}

      {state.status && (
        <p className="flex items-center gap-2 text-sm text-[#6b7280]">
          <Loader2 size={14} strokeWidth={2} className="animate-spin text-[#ff6747]" />
          {state.status}
        </p>
      )}

      {state.error && (
        <div className="rounded-xl border border-[#f6d5cd] bg-[#fff4f1] px-4 py-3 text-sm text-[#b4432a]">
          {state.error}
        </div>
      )}

      {state.brief && (
        <section className="rounded-2xl border border-[#eee7e3] bg-white p-4">
          <div className="flex items-center gap-2">
            <Sparkles size={14} strokeWidth={2} className="text-[#8b6df5]" />
            <h2 className="text-sm font-semibold text-[#111827]">{state.brief.brandName}</h2>
            {state.styleFamily && (
              <span className="rounded-md bg-[#fff3ef] px-1.5 py-0.5 text-[10px] font-medium text-[#ff6747]">
                {state.styleFamily}
              </span>
            )}
          </div>
          <p className="mt-2 text-[13px] leading-6 text-[#374151]">{state.brief.summary}</p>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            <BriefField label="Industry" value={state.brief.industry} />
            <BriefField label="Aesthetic" value={state.brief.aesthetic} />
            <BriefField label="Audience" value={state.brief.audience} />
            <BriefField label="Tone" value={state.brief.tone} />
          </dl>
        </section>
      )}

      {imageNotice && (
        <p className="flex items-start gap-2 rounded-xl border border-[#f0e4d6] bg-[#fffaf0] px-4 py-3 text-xs leading-5 text-[#8a6320]">
          <Info size={13} strokeWidth={2} className="mt-0.5 shrink-0" />
          {imageNotice}
        </p>
      )}

      <SectionPreviewList slots={state.slots} />

      {state.templateJson && (
        <section className="rounded-2xl border border-[#eee7e3] bg-white">
          <div className="flex items-center justify-between border-b border-[#f4efec] px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">templates/index.json</h2>
              <p className="mt-0.5 text-[11px] text-[#9aa2af]">
                {composed.length} sections, ready to ship with the base theme
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void copyTemplate()}
                className="flex h-9 items-center gap-2 rounded-lg border border-[#e8e2de] px-3 text-xs font-medium text-[#4b5563] transition hover:bg-[#fff8f5]"
              >
                <Copy size={13} strokeWidth={2} />
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                onClick={() => void downloadTheme()}
                disabled={isExporting || blockingErrors.length > 0}
                title={
                  blockingErrors.length > 0
                    ? 'Fix the schema errors below before downloading.'
                    : undefined
                }
                className="flex h-9 items-center gap-2 rounded-lg bg-[#ff6747] px-3 text-xs font-medium text-white shadow-[0_10px_18px_rgba(255,103,71,0.22)] transition hover:bg-[#f85b3a] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isExporting ? (
                  <Loader2 size={13} strokeWidth={2} className="animate-spin" />
                ) : (
                  <Download size={13} strokeWidth={2} />
                )}
                {isExporting ? 'Building…' : 'Download theme'}
              </button>
            </div>
          </div>

          {exportError && (
            <p className="border-b border-[#f4efec] bg-[#fff4f1] px-4 py-2.5 text-xs text-[#b4432a]">
              {exportError}
            </p>
          )}

          {isValidating && (
            <p className="flex items-center gap-2 border-b border-[#f4efec] px-4 py-2.5 text-xs text-[#6b7280]">
              <Loader2 size={12} strokeWidth={2} className="animate-spin text-[#ff6747]" />
              Checking the composition against the base theme schemas…
            </p>
          )}

          {blockingErrors.length > 0 && (
            <div className="border-b border-[#f4efec] bg-[#fff4f1] px-4 py-3">
              <p className="text-xs font-semibold text-[#b4432a]">
                {blockingErrors.length} schema {blockingErrors.length === 1 ? 'error' : 'errors'} —
                fix before downloading
              </p>
              <ul className="mt-2 space-y-1.5">
                {blockingErrors.slice(0, 8).map((finding, index) => (
                  <li key={`${finding.instanceId}-${index}`} className="text-xs leading-5 text-[#8c3a24]">
                    <span className="font-medium">
                      {sectionNames.get(finding.instanceId) ?? finding.sectionType}
                    </span>
                    {' · '}
                    {finding.message}
                  </li>
                ))}
              </ul>
              {blockingErrors.length > 8 && (
                <p className="mt-1.5 text-[11px] text-[#a8664f]">
                  and {blockingErrors.length - 8} more
                </p>
              )}
            </div>
          )}

          {(ruleWarnings.length > 0 || reviewFindings.length > 0) && (
            <div className="border-b border-[#f4efec] bg-[#fffaf0] px-4 py-3">
              <button
                onClick={() => setShowReview((prev) => !prev)}
                className="flex items-center gap-1.5 text-xs font-medium text-[#8a6320] transition hover:text-[#6d4d16]"
              >
                <Info size={12} strokeWidth={2} />
                {ruleWarnings.length + reviewFindings.length} suggestion
                {ruleWarnings.length + reviewFindings.length === 1 ? '' : 's'}
                <span className="text-[#a8874a]">{showReview ? '(hide)' : '(show)'}</span>
              </button>
              {showReview && (
                <ul className="mt-2 space-y-1.5">
                  {ruleWarnings.map((finding, index) => (
                    <li key={`w-${index}`} className="text-xs leading-5 text-[#8a6320]">
                      <span className="font-medium">
                        {sectionNames.get(finding.instanceId) ?? finding.sectionType}
                      </span>
                      {' · '}
                      {finding.message}
                    </li>
                  ))}
                  {reviewFindings.map((finding, index) => (
                    <li key={`r-${index}`} className="text-xs leading-5 text-[#8a6320]">
                      {finding.instanceId && (
                        <span className="font-medium">
                          {sectionNames.get(finding.instanceId) ?? finding.instanceId}
                          {' · '}
                        </span>
                      )}
                      {finding.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {state.validation &&
            blockingErrors.length === 0 &&
            ruleWarnings.length === 0 &&
            reviewFindings.length === 0 && (
              <p className="border-b border-[#f4efec] px-4 py-2.5 text-xs text-[#6b7280]">
                Validated against the base theme schemas
                {state.validation.reviewSkipped ? ' (copy review unavailable)' : ''}.
              </p>
            )}

          <pre className="max-h-80 overflow-auto px-4 py-3 font-mono text-[11px] leading-5 text-[#4b5563]">
            {state.templateJson}
          </pre>
        </section>
      )}
    </div>
  );
}

/** Filename-safe brand slug, mirroring `slugify` in `lib/shopify/liquid.ts`. */
function slugifyBrand(brandName: string | undefined): string {
  const slug = (brandName ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'storefront';
}

function BriefField({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-[#9aa2af]">{label}</dt>
      <dd className="mt-0.5 text-[13px] text-[#374151]">{value}</dd>
    </div>
  );
}
