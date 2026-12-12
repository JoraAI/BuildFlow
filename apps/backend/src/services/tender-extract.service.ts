/**
 * BuildFlow - Shared document text extraction helpers.
 *
 * Minimal IM-branch copy: extractText + callLlmForExtraction for bill/inventory OCR.
 * Full tender BOQ matching (rateAnalysis) is not available on this branch.
 */
import { logger } from '../config/logger';
import { resolveLlmConfig, resolveLlmVisionConfig, type LlmConfig } from './integration.service';

const EXTRACTION_SYSTEM =
  'You are a document extraction engine for Indian business software. ' +
  'Return ONLY valid JSON matching the schema. No prose, markdown, or code fences.';

function llmProviderExtras(apiUrl: string): Record<string, unknown> {
  // DeepSeek defaults to thinking mode; JSON/vision extract needs final content in `message.content`.
  if (apiUrl.includes('deepseek.com')) {
    return { thinking: { type: 'disabled' } };
  }
  return {};
}

async function postChatCompletion(
  cfg: LlmConfig,
  model: string,
  messages: Array<{ role: 'system' | 'user'; content: string | unknown[] }>,
): Promise<string | null> {
  try {
    const res = await fetch(`${cfg.apiUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 4000,
        messages,
        response_format: { type: 'json_object' },
        ...llmProviderExtras(cfg.apiUrl),
      }),
    });
    if (!res.ok) {
      logger.warn('LLM extraction call failed', { status: res.status, model });
      return null;
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
    };
    const msg = data.choices?.[0]?.message;
    return msg?.content?.trim() || msg?.reasoning_content?.trim() || null;
  } catch (err) {
    logger.warn('LLM extraction call error', { error: String(err), model });
    return null;
  }
}

export async function extractText(
  fileContentBase64: string,
  contentType: string,
  filename?: string,
): Promise<string> {
  const buf = Buffer.from(fileContentBase64, 'base64');
  const lowerName = (filename ?? '').toLowerCase();
  const looksExcel =
    contentType.includes('spreadsheet') ||
    contentType.includes('excel') ||
    contentType.includes('sheet') ||
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.xlsm') ||
    (contentType.includes('octet-stream') &&
      (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xlsm')));

  // Prefer Excel when the filename/MIME says so — mobile often sends
  // application/octet-stream for .xlsx, which would otherwise hit pdf-parse first.
  if (looksExcel) {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
      const lines: string[] = [];
      wb.eachSheet((sheet) => {
        sheet.eachRow((row) => {
          const vals = (row.values as unknown[])
            .filter((v) => v !== null && v !== undefined)
            .map((v) => String(v));
          if (vals.length) lines.push(vals.join('\t'));
        });
      });
      const text = lines.join('\n');
      if (text.trim()) return text;
    } catch (err) {
      logger.debug('Excel parse failed', { error: String(err), filename });
    }
  }

  const looksPdf =
    contentType.includes('pdf') || lowerName.endsWith('.pdf') || buf.subarray(0, 5).toString() === '%PDF-';
  if (looksPdf) {
    const { extractPdfTextFromBase64 } = await import('./pdf-inbound.util');
    const text = await extractPdfTextFromBase64(buf.toString('base64'));
    if (text.trim()) return text;
    return '';
  }

  if (contentType.includes('octet-stream') && !looksExcel) {
    // Unknown binary — do not decode as UTF-8 (PDFs often mislabeled as octet-stream).
    return '';
  }

  // Last-chance Excel if MIME was wrong but PDF returned nothing
  try {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const lines: string[] = [];
    wb.eachSheet((sheet) => {
      sheet.eachRow((row) => {
        const vals = (row.values as unknown[])
          .filter((v) => v !== null && v !== undefined)
          .map((v) => String(v));
        if (vals.length) lines.push(vals.join('\t'));
      });
    });
    const text = lines.join('\n');
    if (text.trim()) return text;
  } catch (err) {
    logger.debug('Excel fallback parse failed', { error: String(err), filename });
  }

  if (contentType.startsWith('text/') || lowerName.endsWith('.txt') || lowerName.endsWith('.csv')) {
    return buf.toString('utf8');
  }
  return '';
}

export async function callLlmForExtraction(
  companyId: string,
  prompt: string,
): Promise<string | null> {
  const cfg = await resolveLlmConfig(companyId);
  if (!cfg) return null;
  return postChatCompletion(cfg, cfg.model, [
    { role: 'system', content: EXTRACTION_SYSTEM },
    { role: 'user', content: prompt },
  ]);
}

export type VisionImageInput = { mime: string; base64: string };

export async function callLlmForVisionExtraction(
  companyId: string,
  input: { prompt: string; images: VisionImageInput[]; supplementalText?: string },
): Promise<string | null> {
  const cfg = await resolveLlmVisionConfig(companyId);
  if (!cfg || input.images.length === 0) return null;

  const parts: Array<{ type: string; text?: string; image_url?: { url: string } }> = [];
  const intro =
    (input.supplementalText?.trim()
      ? `Supplemental OCR/text from the document:\n${input.supplementalText.trim()}\n\n`
      : '') + input.prompt;
  parts.push({ type: 'text', text: intro });

  const maxImages = 3;
  for (const img of input.images.slice(0, maxImages)) {
    const mime = img.mime.startsWith('image/') ? img.mime : 'image/jpeg';
    parts.push({
      type: 'image_url',
      image_url: { url: `data:${mime};base64,${img.base64}` },
    });
  }

  return postChatCompletion(cfg, cfg.visionModel, [
    { role: 'system', content: EXTRACTION_SYSTEM },
    { role: 'user', content: parts },
  ]);
}

export type ReconcileLineInput = {
  index: number;
  description: string;
  sku: string | null;
  quantity: number;
  candidates: Array<{ id: string; name: string }>;
};

export async function callLlmForReconcile(
  companyId: string,
  input: { externalPoNumber?: string | null; lines: ReconcileLineInput[] },
): Promise<string | null> {
  const cfg = await resolveLlmConfig(companyId);
  if (!cfg || input.lines.length === 0) return null;

  const prompt =
    'Match each purchase-order line to at most one catalog item from the candidates list. ' +
    'Return STRICT JSON: {"lines":[{"index":number,"resourceId":string|null,"reason":string}]}. ' +
    'Only use resourceId values from the candidate lists; use null when none fit.\n\n' +
    JSON.stringify(
      {
        externalPoNumber: input.externalPoNumber ?? null,
        lines: input.lines.map((l) => ({
          index: l.index,
          description: l.description,
          sku: l.sku,
          quantity: l.quantity,
          candidates: l.candidates,
        })),
      },
      null,
      0,
    );

  return postChatCompletion(cfg, cfg.model, [
    { role: 'system', content: EXTRACTION_SYSTEM },
    { role: 'user', content: prompt },
  ]);
}
