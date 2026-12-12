/**
 * PDF text + rasterization for inbound PO (pdf-parse v2 API).
 */
import { PDFParse } from 'pdf-parse';
import { logger } from '../config/logger';
import type { VisionImageInput } from './tender-extract.service';
import { MAX_VISION_IMAGES } from './inbound-po-routing';

export function isPdfAttachment(att: { contentType: string; filename: string }): boolean {
  const lower = att.filename.toLowerCase();
  return att.contentType.includes('pdf') || lower.endsWith('.pdf');
}

export function looksLikePdfBinaryText(text: string): boolean {
  const t = text.trimStart();
  return t.startsWith('%PDF-') || (t.includes('%PDF-') && t.includes('endobj'));
}

export async function extractPdfTextFromBase64(base64: string): Promise<string> {
  const buf = Buffer.from(base64, 'base64');
  const parser = new PDFParse({ data: buf });
  try {
    const result = await parser.getText();
    return (result.text ?? '').trim();
  } catch (err) {
    logger.debug('PDFParse getText failed', { error: String(err) });
    return '';
  } finally {
    await parser.destroy();
  }
}

/** Render first pages as PNG for vision LLM when text extract is sparse. */
export async function pdfPagesToVisionImages(
  base64: string,
  maxPages = MAX_VISION_IMAGES,
): Promise<VisionImageInput[]> {
  const buf = Buffer.from(base64, 'base64');
  const parser = new PDFParse({ data: buf });
  try {
    const shot = await parser.getScreenshot({ first: maxPages, scale: 1.5, imageBuffer: true });
    const pages = shot.pages ?? [];
    const out: VisionImageInput[] = [];
    for (const page of pages.slice(0, maxPages)) {
      const data = page.data as Buffer | undefined;
      if (!data?.length) continue;
      out.push({ mime: 'image/png', base64: data.toString('base64') });
    }
    return out;
  } catch (err) {
    logger.warn('PDFParse getScreenshot failed', { error: String(err) });
    return [];
  } finally {
    await parser.destroy();
  }
}