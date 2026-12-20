/**
 * Shared upload → text/vision prep for PO inbox ingest and mailroom dispatch proofs.
 */
import {
  collectVisionImages,
  isImageAttachment,
  isPdfAttachment,
  SPARSE_TEXT_CHARS,
  type AttachmentMeta,
} from './inbound-po-routing';
import { extractText, callLlmForExtraction, callLlmForVisionExtraction, type VisionImageInput } from './tender-extract.service';
import { looksLikePdfBinaryText, pdfPagesToVisionImages } from './pdf-inbound.util';

export type InboundDocumentLlmPrep = {
  text: string;
  visionImages: VisionImageInput[];
};

export function attachmentMetaFromUpload(
  fileContent: string,
  filename: string,
  contentType: string,
): AttachmentMeta {
  return { filename, contentType, base64: fileContent };
}

/** Same PDF text + page screenshots path as customer PO inbox ingest. */
export async function prepareInboundUploadForLlm(
  fileContent: string,
  filename: string,
  contentType: string,
): Promise<InboundDocumentLlmPrep> {
  const att = attachmentMetaFromUpload(fileContent, filename, contentType);
  let text = await extractText(fileContent, contentType, filename);
  let visionImages = collectVisionImages([att]);

  if (visionImages.length === 0 && isPdfAttachment(att)) {
    const sparse = text.trim().length < SPARSE_TEXT_CHARS || looksLikePdfBinaryText(text);
    if (sparse) {
      visionImages = await pdfPagesToVisionImages(fileContent);
    }
  }

  if (visionImages.length === 0 && isImageAttachment(att) && att.base64) {
    const mime = contentType.startsWith('image/') ? contentType : 'image/jpeg';
    visionImages = [{ mime, base64: fileContent }];
  }

  return { text, visionImages };
}

export function parseLlmJsonPayload(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence?.[1]) {
      return JSON.parse(fence[1].trim()) as Record<string, unknown>;
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('Could not parse AI response as JSON');
  }
}

export async function runInboundDocumentLlm(
  companyId: string,
  prompt: string,
  prep: InboundDocumentLlmPrep,
): Promise<{ raw: string | null; method: 'text' | 'vision' | 'vision+text' }> {
  const supplemental = prep.text.trim();
  if (prep.visionImages.length > 0) {
    const raw =
      (await callLlmForVisionExtraction(companyId, {
        prompt,
        images: prep.visionImages,
        supplementalText: supplemental || undefined,
      })) ??
      (supplemental ? await callLlmForExtraction(companyId, `${prompt}\n\n--- DOCUMENT TEXT ---\n${supplemental}`) : null);
    const method = raw && prep.visionImages.length > 0 && supplemental ? 'vision+text' : prep.visionImages.length > 0 ? 'vision' : 'text';
    return { raw, method };
  }
  if (!supplemental) {
    return { raw: null, method: 'text' };
  }
  const raw = await callLlmForExtraction(companyId, `${prompt}\n\n--- DOCUMENT TEXT ---\n${supplemental}`);
  return { raw, method: 'text' };
}