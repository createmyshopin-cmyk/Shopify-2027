'use client';

/**
 * Structured preview of a composed home page.
 *
 * Deliberately does NOT render Liquid. The base theme's sections depend on
 * Shopify's runtime (`snippets/`, `settings_data.json`, live product data), so
 * anything we drew locally would be a guess. Instead this shows exactly what
 * gets written into `templates/index.json`: the ordered sections, the copy the
 * model wrote into each real setting, and the generated images. Shopify remains
 * the source of truth for how it looks.
 */

import Image from 'next/image';
import { AlertTriangle, Check, ImageIcon, Loader2 } from 'lucide-react';
import type { ComposedSection, PlannedSlot } from '@/lib/compose/events';

export interface PreviewSlot {
  slot: PlannedSlot;
  section: ComposedSection | null;
  error: string | null;
}

/** Copy fields shown before the card is expanded. */
const COLLAPSED_FIELDS = 4;

function similarityLabel(value: number): string {
  return `${Math.round(value * 100)}% match`;
}

export default function SectionPreviewList({ slots }: { slots: PreviewSlot[] }) {
  if (slots.length === 0) return null;

  return (
    <ol className="space-y-3">
      {slots.map((entry, index) => (
        <SectionCard key={entry.slot.instanceId} entry={entry} position={index + 1} />
      ))}
    </ol>
  );
}

function SectionCard({ entry, position }: { entry: PreviewSlot; position: number }) {
  const { slot, section, error } = entry;
  const fields = section?.preview ?? [];
  const visible = fields.slice(0, COLLAPSED_FIELDS);
  const hidden = fields.length - visible.length;

  return (
    <li className="overflow-hidden rounded-2xl border border-[#eee7e3] bg-white">
      <div className="flex items-start gap-3 border-b border-[#f4efec] px-4 py-3">
        <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-[#fff3ef] text-[11px] font-semibold text-[#ff6747]">
          {position}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-[#111827]">{slot.displayName}</p>
            <StatusIcon section={section} error={error} />
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] text-[#9aa2af]">{slot.sectionType}</p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          <Chip>{slot.role}</Chip>
          <Chip>{slot.styleFamily}</Chip>
          <Chip>{similarityLabel(slot.similarity)}</Chip>
        </div>
      </div>

      {error && (
        <p className="border-b border-[#f4efec] bg-[#fff4f1] px-4 py-2.5 text-xs text-[#b4432a]">
          {error}
        </p>
      )}

      {section?.needsShopifyData && (
        <p className="flex items-start gap-2 border-b border-[#f4efec] bg-[#fffaf0] px-4 py-2.5 text-xs text-[#8a6320]">
          <AlertTriangle size={13} strokeWidth={2} className="mt-0.5 shrink-0" />
          Renders live products or collections — it will look empty until your store has catalog
          data.
        </p>
      )}

      {section && (
        <div className="space-y-3 px-4 py-3">
          {visible.length > 0 && (
            <dl className="space-y-2">
              {visible.map((field) => (
                <div key={`${field.label}-${field.value}`}>
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-[#9aa2af]">
                    {field.label}
                  </dt>
                  <dd className="mt-0.5 line-clamp-3 text-[13px] leading-5 text-[#374151]">
                    {field.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {hidden > 0 && (
            <p className="text-[11px] text-[#9aa2af]">
              +{hidden} more field{hidden === 1 ? '' : 's'} written into the section
            </p>
          )}

          {section.images.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {section.images.map((image) => (
                <figure
                  key={`${image.blockId ?? 'section'}-${image.settingId}`}
                  className="w-[120px]"
                >
                  <div className="relative h-[90px] w-[120px] overflow-hidden rounded-lg border border-[#eee7e3] bg-[#faf7f5]">
                    <Image
                      src={image.url}
                      alt={image.prompt}
                      fill
                      unoptimized
                      sizes="120px"
                      className="object-cover"
                    />
                  </div>
                  <figcaption className="mt-1 flex items-center gap-1 text-[10px] text-[#9aa2af]">
                    <ImageIcon size={10} strokeWidth={2} />
                    <span className="truncate">{image.label}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}

          {section.blocks.length > 0 && (
            <p className="text-[11px] text-[#9aa2af]">
              {section.blocks.length} block{section.blocks.length === 1 ? '' : 's'}
            </p>
          )}
        </div>
      )}

      {!section && !error && (
        <p className="px-4 py-3 text-xs text-[#9aa2af]">Writing copy for this section…</p>
      )}
    </li>
  );
}

function StatusIcon({ section, error }: { section: ComposedSection | null; error: string | null }) {
  if (error) {
    return <AlertTriangle size={14} strokeWidth={2} className="shrink-0 text-[#c0432f]" />;
  }
  if (section) {
    return <Check size={14} strokeWidth={2.6} className="shrink-0 text-[#35b86b]" />;
  }
  return <Loader2 size={13} strokeWidth={2} className="shrink-0 animate-spin text-[#9aa2af]" />;
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-md bg-[#f6f2ef] px-1.5 py-0.5 text-[10px] font-medium text-[#6b7280]">
      {children}
    </span>
  );
}
