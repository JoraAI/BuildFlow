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
    const fn = meta.filename.toLowerCase();
    if (/(logo|signature|banner|icon|emoji|sticker|whatsapp)/i.test(fn)) return false;
    return true;
  }

  return false;
}

export function textHintsPurchaseOrder(text: string): boolean {
  const hay = text.toLowerCase();
  return /(purchase\s*order|\bpo\b|\bpo\.|indent|\border\s*no|order\s*#|qty|quantity|amount|subtotal|grand\s*total|rs\.|₹|supply|bill\s*to|ship\s*to|gstin|hsn)/i.test(
    hay,
  );
}

export function attachmentSetHasPoDocument(attachments: AttachmentMeta[]): boolean {
  return attachments.some((a) => isPdfAttachment(a) || looksLikeExcel(a));
}

type PoExtractShape = {
  isPurchaseOrder?: boolean | null;
  externalPoNumber?: string | null;
  notes?: string | null;
  confidence?: number | null;
  lines: Array<{ description?: string | null; quantity?: number | null; keep?: boolean | null }>;
};

/** AI explicitly declined — final reject in hybrid pipeline. */
export function aiExtractDeclaresNotPo(extract: PoExtractShape): boolean {
  if (extract.isPurchaseOrder === false) return true;
  const notes = (extract.notes ?? '').toLowerCase();
  return notes.includes('not_a_purchase_order') || notes.includes('not a purchase order');
}

/** AI explicitly accepted — still needs minimal line content to build a draft. */
export function aiExtractDeclaresPo(extract: PoExtractShape): boolean {
  return extract.isPurchaseOrder === true;
}

export function meaningfulPoLines(
  extract: PoExtractShape,
): Array<{ description: string; quantity: number }> {
  return extract.lines
    .filter((l) => l.keep !== false && (l.quantity ?? 0) > 0)
    .map((l) => ({ description: (l.description ?? '').trim(), quantity: l.quantity ?? 0 }))
    .filter((l) => {
      if (l.description.length < 3) return false;
      if (/^(hi|hello|hey|ok|okay|thanks|thank\s*you|good\s*morning|namaste|yes|no)$/i.test(l.description))
        return false;
      if (/^https?:\/\//i.test(l.description)) return false;
      return true;
    });
}

/** Backup heuristic when the model omits isPurchaseOrder (legacy / partial JSON). */
export function extractQualifiesAsPurchaseOrder(extract: PoExtractShape): boolean {
  if (aiExtractDeclaresNotPo(extract)) return false;

  const productLines = meaningfulPoLines(extract);
  if (productLines.length === 0) return false;

  if (extract.externalPoNumber?.trim()) return true;

  if (productLines.length >= 2) return true;

  const only = productLines[0]!;
  const hay = `${only.description}\n${extract.notes ?? ''}`;
  if (textHintsPurchaseOrder(hay)) return true;
  if (only.quantity > 1 && only.description.length >= 4) return true;

  const conf = extract.confidence;
  if (conf != null && conf < 0.4) return false;

  return false;
}

/**
 * Hybrid gate after LLM: AI flag wins; heuristics only when isPurchaseOrder is absent.
 */
export function purchaseOrderAcceptedAfterAi(extract: PoExtractShape): boolean {
  if (aiExtractDeclaresNotPo(extract)) return false;
  const productLines = meaningfulPoLines(extract);
  if (productLines.length === 0) return false;
  if (aiExtractDeclaresPo(extract)) return true;
  return extractQualifiesAsPurchaseOrder(extract);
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