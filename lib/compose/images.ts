/**
 * Turn a section's image prompts into ImageKit text-to-image URLs.
 *
 * URL-only: `buildGenImageUrl` composes a delivery URL that ImageKit renders on
 * first request, so there is no upload step and no added latency here.
 *
 * IMPORTANT: these URLs are for the structured PREVIEW only. Shopify's
 * `image_picker` setting stores a `shopify://shop_images/...` reference and
 * rejects arbitrary URLs, so the exporter must not write them into the template.
 * Sections fall back to `placeholder_svg_tag` until the merchant picks an image.
 */

import { buildGenImageUrl, isImageKitConfigured } from '@/lib/images/imagekit';
import type { ImageSlot } from '@/lib/sections/types';
import type { ComposedImage } from './events';

/** Default render size when a slot's schema gives no recommendation. */
const DEFAULT_WIDTH = 1200;
const DEFAULT_HEIGHT = 900;

/** True when generated images can be produced at all. */
export { isImageKitConfigured };

/**
 * Compose one image URL for a slot.
 *
 * `seed` keeps two slots that share a prompt from resolving to the same cached
 * ImageKit path — the endpoint caches per URL, so an unseeded duplicate prompt
 * would render the identical photo twice on one page.
 */
export function buildSlotImage(input: {
  slot: ImageSlot;
  prompt: string;
  blockId?: string | null;
  seed: string;
}): ComposedImage | null {
  const prompt = input.prompt.trim();
  if (!prompt) return null;

  const url = buildGenImageUrl(prompt, {
    width: input.slot.recommendedWidth ?? DEFAULT_WIDTH,
    height: input.slot.recommendedHeight ?? DEFAULT_HEIGHT,
    seed: input.seed,
  });
  if (!url) return null;

  return {
    settingId: input.slot.id,
    blockId: input.blockId ?? null,
    label: input.slot.label,
    prompt,
    url,
  };
}
