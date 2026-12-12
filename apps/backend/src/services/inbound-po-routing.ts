/**
 * Inbound PO extraction route selection (unit-tested).
 */
import type { VisionImageInput } from './tender-extract.service';

export const SPARSE_TEXT_CHARS = 200;
export const MAX_VISION_IMAGES = 3;

export type AttachmentMeta = {
  filename: string;
  contentType: string;
  base64?: string;
};

export function isImageAttachment(att: AttachmentMeta): boolean {
  return /^image\//.test(att.contentType) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(att.filename);
}

export function looksLikeExcel(att: AttachmentMeta): boolean {
  const lower = att.filename.toLowerCase();
  return (
    att.contentType.includes('spreadsheet') ||
    att.contentType.includes('excel') ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.xlsm')
  );
}

export function collectVisionImages(attachments: AttachmentMeta[]): VisionImageInput[] {
  const out: VisionImageInput[] = [];
  for (const att of attachments) {
    if (!att.base64 || !isImageAttachment(att)) continue;
    const mime = att.contentType.startsWith('image/') ? att.contentType : 'image/jpeg';
    out.push({ mime, base64: att.base64 });
    if (out.length >= MAX_VISION_IMAGES) break;
  }
  return out;
}

export type ExtractionRoute = 'text' | 'vision';

/**
 * Prefer vision when images are present or PDF/text body is too sparse for reliable parse.
 * Excel stays on text path.
 */
export function chooseExtractionRoute(
  attachments: AttachmentMeta[],
  combinedTextLength: number,
): { route: ExtractionRoute; visionImages: VisionImageInput[] } {
  const visionImages = collectVisionImages(attachments);
  const hasExcel = attachments.some(looksLikeExcel);
  if (hasExcel && combinedTextLength > SPARSE_TEXT_CHARS) {
    return { route: 'text', visionImages };
  }
  if (visionImages.length > 0) {
    return { route: 'vision', visionImages };
  }
  const hasPdf = attachments.some(
    (a) =>
      a.contentType.includes('pdf') ||
      a.filename.toLowerCase().endsWith('.pdf'),
  );
  if (hasPdf && combinedTextLength < SPARSE_TEXT_CHARS) {
    return { route: 'text', visionImages };
  }
  return { route: 'text', visionImages };
}

export function extractionMethodFromRoute(
  route: ExtractionRoute,
  supplementalTextUsed: boolean,
): 'text' | 'vision' | 'vision+text' {
  if (route === 'text') return 'text';
  return supplementalTextUsed ? 'vision+text' : 'vision';
}