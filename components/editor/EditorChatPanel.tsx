'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { AtSign, ArrowUp, Check, Loader2, Paperclip, Plus, Sparkles, SquarePen, X } from 'lucide-react';
import { useBuilder } from './BuilderContext';
import {
  DESIGN_FILE_ACCEPT,
  uploadDesignReference,
  validateDesignFile,
} from '@/lib/design-upload';

/** Used when a design image is sent with no typed prompt. */
const DESIGN_ONLY_PROMPT = 'Recreate the attached design as a Shopify page.';

export default function EditorChatPanel() {
  const { projectId, messages, pages, isStreaming, generatingPageId, error, sendMessage, newChat } =
    useBuilder();
  const [draft, setDraft] = useState('');
  // The picked file plus its preview object URL, kept together so the URL is
  // created and revoked exactly alongside the attachment it belongs to.
  const [attachment, setAttachment] = useState<{ file: File; previewUrl: string } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const generatingPage = pages.find((p) => p.id === generatingPageId) ?? null;
  const canSubmit = (draft.trim().length > 0 || attachment != null) && !isStreaming && !isUploading;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, generatingPageId]);

  function pickFile(file: File | null) {
    if (!file) return;
    const invalid = validateDesignFile(file);
    if (invalid) {
      setUploadError(invalid);
      return;
    }
    setUploadError(null);
    setAttachment((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return { file, previewUrl: URL.createObjectURL(file) };
    });
  }

  function clearAttachment() {
    setAttachment((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    setUploadError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function submit() {
    if (!canSubmit) return;
    const text = draft.trim();

    if (!attachment) {
      sendMessage(text);
      setDraft('');
      return;
    }

    setIsUploading(true);
    setUploadError(null);
    try {
      const uploaded = await uploadDesignReference(projectId, attachment.file);
      sendMessage(text || DESIGN_ONLY_PROMPT, {
        designImage: { url: uploaded.url, mimeType: uploaded.mimeType },
      });
      setDraft('');
      clearAttachment();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to upload the design image.');
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <aside className="flex w-[360px] shrink-0 flex-col border-r border-[#ece6e2] bg-white">
      <div className="flex items-center justify-between px-5 pb-4 pt-5">
        <button
          onClick={newChat}
          className="flex items-center gap-2 text-[15px] font-semibold text-[#ff6747] transition hover:text-[#f85b3a]"
        >
          <Plus size={18} strokeWidth={2.2} />
          New chat
        </button>
        <button
          aria-label="Edit chat"
          className="grid h-9 w-9 place-items-center rounded-lg border border-[#e8e2de] bg-white text-[#4b5563] transition hover:bg-[#fff8f5]"
        >
          <SquarePen size={16} strokeWidth={1.9} />
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 space-y-5 overflow-y-auto px-5 pb-6">
        <p className="text-xs font-medium text-[#9aa2af]">Today</p>

        {messages.length === 0 && !isStreaming && (
          <div className="flex gap-3">
            <span className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-[#f0e9ff] text-[#8b6df5]">
              <Sparkles size={14} fill="currentColor" strokeWidth={1.5} />
            </span>
            <div className="max-w-[85%] rounded-2xl rounded-tl-md border border-[#eee7e3] bg-white px-4 py-3 text-sm leading-6 text-[#374151]">
              Describe the storefront you want and I&apos;ll build it page by page.
            </div>
          </div>
        )}

        {messages.map((message) => {
          if (message.role === 'user') {
            return (
              <div key={message.id} className="flex justify-end">
                <div className="max-w-[85%] space-y-2 rounded-2xl rounded-tr-md bg-[#fff3ef] px-4 py-3 text-sm leading-6 text-[#111827]">
                  {message.imageUrl && (
                    <Image
                      src={message.imageUrl}
                      alt="Attached design reference"
                      width={220}
                      height={140}
                      unoptimized
                      className="h-auto w-full rounded-lg border border-[#f0d9d1] object-cover"
                    />
                  )}
                  <p className="whitespace-pre-wrap">{message.content}</p>
                </div>
              </div>
            );
          }
          return (
            <div key={message.id} className="flex gap-3">
              <span className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-[#f0e9ff] text-[#8b6df5]">
                <Sparkles size={14} fill="currentColor" strokeWidth={1.5} />
              </span>
              <div className="max-w-[85%] rounded-2xl rounded-tl-md border border-[#eee7e3] bg-white px-4 py-3 text-sm leading-6 text-[#374151]">
                {message.content ? (
                  <span className="whitespace-pre-wrap">{message.content}</span>
                ) : (
                  <span className="inline-flex gap-1 py-1">
                    <Dot /> <Dot delay="150ms" /> <Dot delay="300ms" />
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {generatingPage && (
          <div className="rounded-2xl border border-[#eee7e3] bg-[#fffdfc] p-4">
            <div className="flex items-center gap-3 text-sm">
              <span className="grid h-5 w-5 shrink-0 place-items-center text-[#9aa2af]">
                <Loader2 size={15} strokeWidth={2} className="animate-spin" />
              </span>
              <span className="font-medium text-[#374151]">
                Generating the {generatingPage.label}…
              </span>
            </div>
            {generatingPage.html && (
              <p className="mt-2 pl-8 text-xs text-[#9aa2af]">
                Streaming sections into the live preview →
              </p>
            )}
          </div>
        )}

        {pages.some((p) => p.status === 'ready') && !isStreaming && (
          <div className="flex items-center gap-2 pl-9 text-xs font-medium text-[#35b86b]">
            <Check size={13} strokeWidth={2.6} /> Preview updated
          </div>
        )}

        {(error || uploadError) && (
          <div className="rounded-xl border border-[#f6d5cd] bg-[#fff4f1] px-4 py-3 text-sm text-[#b4432a]">
            {uploadError ?? error}
          </div>
        )}
      </div>

      <div className="border-t border-[#f0ebe7] p-4">
        <div className="rounded-2xl border border-[#e8e2de] bg-white p-3 shadow-[0_10px_24px_rgba(31,41,55,0.05)]">
          {attachment && (
            <div className="mb-2 flex items-center gap-2 rounded-xl border border-[#eee7e3] bg-[#fffdfc] p-2">
              <Image
                src={attachment.previewUrl}
                alt="Design reference to recreate"
                width={40}
                height={40}
                unoptimized
                className="h-10 w-10 rounded-lg border border-[#eee7e3] object-cover"
              />
              <span className="flex-1 truncate text-xs text-[#6b7280]">
                {isUploading ? 'Uploading design…' : attachment.file.name}
              </span>
              <button
                aria-label="Remove attached design"
                onClick={clearAttachment}
                disabled={isUploading}
                className="grid h-7 w-7 place-items-center rounded-lg text-[#9aa2af] transition hover:bg-[#fff3ef] disabled:opacity-50"
              >
                <X size={14} strokeWidth={2.2} />
              </button>
            </div>
          )}
          <textarea
            aria-label="Ask anything about your theme"
            placeholder="Ask anything about your theme..."
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            disabled={isStreaming}
            className="w-full resize-none border-0 bg-transparent px-1 py-1 text-sm text-[#111827] outline-none placeholder:text-[#9aa2af] disabled:opacity-60"
          />
          <div className="flex items-center justify-between pt-1">
            <div className="flex gap-1.5">
              <button
                aria-label="AI suggestions"
                className="grid h-9 w-9 place-items-center rounded-lg text-[#6b7280] transition hover:bg-[#fff3ef]"
              >
                <Sparkles size={16} strokeWidth={1.9} />
              </button>
              <button
                aria-label="Mention"
                className="grid h-9 w-9 place-items-center rounded-lg text-[#6b7280] transition hover:bg-[#fff3ef]"
              >
                <AtSign size={16} strokeWidth={1.9} />
              </button>
              <button
                aria-label="Attach a design image"
                onClick={() => fileInputRef.current?.click()}
                disabled={isStreaming || isUploading}
                className="grid h-9 w-9 place-items-center rounded-lg text-[#6b7280] transition hover:bg-[#fff3ef] disabled:opacity-50"
              >
                <Paperclip size={16} strokeWidth={1.9} />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept={DESIGN_FILE_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  pickFile(e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
              />
            </div>
            <button
              aria-label="Send message"
              onClick={() => void submit()}
              disabled={!canSubmit}
              className="grid h-9 w-9 place-items-center rounded-lg bg-[#ff6747] text-white shadow-[0_10px_18px_rgba(255,103,71,0.22)] transition hover:bg-[#f85b3a] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isStreaming || isUploading ? (
                <Loader2 size={17} strokeWidth={2.2} className="animate-spin" />
              ) : (
                <ArrowUp size={18} strokeWidth={2.2} />
              )}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

function Dot({ delay = '0ms' }: { delay?: string }) {
  return (
    <span
      className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-[#c5bfd8]"
      style={{ animationDelay: delay }}
    />
  );
}
