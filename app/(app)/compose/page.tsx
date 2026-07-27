'use client';

import ComposePanel from '@/components/compose/ComposePanel';

/**
 * Section-matching mode: prompt → vector-matched Horizon Pro sections → composed
 * home page. Runs alongside the HTML builder in `/editor/[projectId]`, which is
 * unchanged.
 */
export default function ComposePage() {
  return (
    <div className="min-h-screen bg-[#fffdfc] px-8 py-10">
      <div className="mx-auto max-w-[960px]">
        <ComposePanel />
      </div>
    </div>
  );
}
