import { insforge } from './insforge';
import { saveDesignReference } from './design-references';

/**
 * Uploading a UI design reference (a PNG/JPG/WebP mockup the AI recreates as a
 * page). Runs in the browser with the signed-in user's JWT, using the same
 * InsForge Storage flow as the project thumbnails in `thumbnail.ts`.
 *
 * The image is downscaled before upload: the server later inlines it as base64
 * into the model request, so a 4K screenshot would otherwise blow up the payload
 * without adding detail the model can use.
 */

/** Public InsForge Storage bucket that holds uploaded design references. */
export const DESIGN_REFERENCES_BUCKET =
  process.env.NEXT_PUBLIC_INSFORGE_DESIGN_REFS_BUCKET?.trim() || 'design-references';

const ACCEPTED_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** Value of the file input's `accept` attribute, kept in sync with the check below. */
export const DESIGN_FILE_ACCEPT = ACCEPTED_MIME_TYPES.join(',');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Longest edge kept after downscaling — plenty of detail for layout analysis. */
const MAX_EDGE = 1600;

export interface DesignImageRef {
  url: string;
  mimeType: string;
}

export interface UploadedDesignReference extends DesignImageRef {
  key: string;
  width: number;
  height: number;
}

/** Validate a picked file. Returns an error message for the UI, or null if OK. */
export function validateDesignFile(file: File): string | null {
  if (!(ACCEPTED_MIME_TYPES as readonly string[]).includes(file.type)) {
    return 'Upload a PNG, JPG, or WebP image.';
  }
  if (file.size > MAX_FILE_BYTES) {
    return 'That image is larger than 10MB. Try a smaller export.';
  }
  return null;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That image could not be read.'));
    };
    img.src = url;
  });
}

/**
 * Downscale to `MAX_EDGE` on the longest side. PNG input stays PNG (screenshots
 * of flat UI compress better and stay sharper as PNG); everything else becomes
 * JPEG. Images already within bounds are passed through untouched.
 */
async function downscaleDesignImage(
  file: File
): Promise<{ blob: Blob; mimeType: string; width: number; height: number }> {
  const img = await loadImage(file);
  const { naturalWidth: width, naturalHeight: height } = img;

  if (!width || !height) throw new Error('That image could not be read.');

  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  if (scale === 1) {
    return { blob: file, mimeType: file.type, width, height };
  }

  const targetWidth = Math.round(width * scale);
  const targetHeight = Math.round(height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('That image could not be processed.');
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mimeType, 0.85)
  );
  if (!blob) throw new Error('That image could not be processed.');

  return { blob, mimeType, width: targetWidth, height: targetHeight };
}

function extensionFor(mimeType: string): string {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

/**
 * Validate, downscale, upload to InsForge Storage, and record the reference row.
 * Throws with a user-facing message on failure — unlike a thumbnail capture, the
 * user is waiting on this and needs to know it didn't work.
 */
export async function uploadDesignReference(
  projectId: string,
  file: File
): Promise<UploadedDesignReference> {
  const invalid = validateDesignFile(file);
  if (invalid) throw new Error(invalid);

  const { blob, mimeType, width, height } = await downscaleDesignImage(file);
  const key = `${projectId}/design-${Date.now()}.${extensionFor(mimeType)}`;

  const bucket = insforge.storage.from(DESIGN_REFERENCES_BUCKET);
  const { data, error } = await bucket.upload(key, blob);
  if (error) {
    throw new Error(error.message ?? 'Failed to upload the design image.');
  }

  let url = data?.url ?? '';
  if (!url) {
    const { data: pub } = bucket.getPublicUrl(data?.key ?? key);
    url = pub?.publicUrl ?? '';
  }
  if (!url) {
    throw new Error('The design image uploaded but no URL was returned.');
  }

  const stored = { key: data?.key ?? key, url, mimeType, width, height };
  await saveDesignReference(projectId, stored);
  return stored;
}
