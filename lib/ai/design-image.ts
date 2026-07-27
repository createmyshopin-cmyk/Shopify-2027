import 'server-only';
import type { DesignImage } from './types';
import type { DesignImageRef } from './schema';

/**
 * Resolving an uploaded design mockup into inline bytes for the model.
 *
 * The browser only sends us a storage URL, so this fetch is driven by
 * client-supplied input. It is therefore restricted to the project's own
 * InsForge origin — without that check the route would be an SSRF primitive that
 * could be pointed at internal services (AGENTS.md §15).
 */

/** Refuse anything larger than this, so one request can't exhaust memory. */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Origins the design image is allowed to come from (the InsForge project host). */
function allowedOrigins(): string[] {
  return [process.env.INSFORGE_URL, process.env.NEXT_PUBLIC_INSFORGE_URL]
    .map((value) => {
      if (!value?.trim()) return null;
      try {
        return new URL(value).origin;
      } catch {
        return null;
      }
    })
    .filter((origin): origin is string => origin !== null);
}

/**
 * Fetch the uploaded design image and return it as base64 for an adapter to send
 * as an image part. Returns null when the image can't be used — a missing or
 * rejected reference degrades the turn to text-only rather than failing it.
 */
export async function fetchDesignImageBytes(
  reference: DesignImageRef | null | undefined,
  abortSignal?: AbortSignal
): Promise<DesignImage | null> {
  if (!reference) return null;

  let origin: string;
  try {
    origin = new URL(reference.url).origin;
  } catch {
    return null;
  }

  if (!allowedOrigins().includes(origin)) {
    console.warn(`[design-image] refused an image from an unexpected origin: ${origin}`);
    return null;
  }

  try {
    const response = await fetch(reference.url, { signal: abortSignal });
    if (!response.ok) return null;

    const declaredLength = Number(response.headers.get('content-length') ?? '0');
    if (declaredLength > MAX_IMAGE_BYTES) return null;

    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) return null;

    return {
      data: Buffer.from(bytes).toString('base64'),
      mimeType: reference.mimeType,
    };
  } catch {
    return null;
  }
}
