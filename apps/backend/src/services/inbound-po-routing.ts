/**
 * Inbound PO extraction route selection (unit-tested).
 */
import { createHash } from 'crypto';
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

/** Skip Gmail signature / footer inline images; WhatsApp uses byte size on the file. */
export const MIN_PO_INLINE_IMAGE_BYTES = 12_000;
export const MIN_PO_IMAGE_BYTES = 8_000;

export function isPdfAttachment(att: AttachmentMeta): boolean {
  return att.contentType.includes('pdf') || att.filename.toLowerCase().endsWith('.pdf');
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

export function isPoInboundAttachment(candidate: {
  filename: string;
  contentType: string;
  size?: number;
  contentDisposition?: string;
}): boolean {
  const meta = { filename: candidate.filename, contentType: candidate.contentType };
  const size = candidate.size ?? 0;
  if (size <= 0) return false;

  if (isPdfAttachment(meta) || looksLikeExcel(meta)) return true;

  if (isImageAttachment(meta)) {
    const disp = (candidate.contentDisposition || '').toLowerCase();
    if (disp === 'inline' && size < MIN_PO_INLINE_IMAGE_BYTES) return false;
    if (size < MIN_PO_IMAGE_BYTES) return false;
    return true;
  }

  return false;
}

export function filterPoInboundAttachments<T extends AttachmentMeta>(
  attachments: T[],
  sizeOf: (att: T) => number = (att) =>
    att.base64 ? Buffer.from(att.base64, 'base64').length : 0,
): T[] {
  return attachments.filter((att) =>
    isPoInboundAttachment({
      filename: att.filename,
      contentType: att.contentType,
      size: sizeOf(att),
    }),
  );
}

/** Dedupe the same PO file sent on both WhatsApp and email within ingest. */
export function poAttachmentFingerprint(attachments: AttachmentMeta[]): string | null {
  const withContent = attachments.filter((a) => a.base64);
  if (withContent.length === 0) return null;
  const primary =
    withContent.find((a) => isPdfAttachment(a) || looksLikeExcel(a)) ?? withContent[0]!;
  return createHash('sha256').update(Buffer.from(primary.base64!, 'base64')).digest('hex');
}

export function poFingerprintExternalId(fingerprint: string): string {
  return `po-fp:${fingerprint}`;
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