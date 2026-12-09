/**
 * BuildFlow - Shared document text extraction helpers.
 *
 * Minimal IM-branch copy: extractText + callLlmForExtraction for bill/inventory OCR.
 * Full tender BOQ matching (rateAnalysis) is not available on this branch.
 */
import { logger } from '../config/logger';
import { resolveLlmConfig } from './integration.service';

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
    lowerName.endsWith('.xlsm');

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

  if (contentType.includes('pdf') || contentType.includes('octet-stream') || lowerName.endsWith('.pdf')) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const pdfParseModule = require('pdf-parse') as (buf: Buffer) => Promise<{ text?: string }>;
      const data = await pdfParseModule(buf);
      const text = data.text ?? '';
      if (text.trim()) return text;
    } catch (err) {
      logger.debug('pdf-parse failed', { error: String(err), filename });
    }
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

  return buf.toString('utf8');
}

export async function callLlmForExtraction(
  companyId: string,
  prompt: string,
): Promise<string | null> {
  const cfg = await resolveLlmConfig(companyId);
  if (!cfg) return null;

  try {
    const res = await fetch(`${cfg.apiUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0,
        max_tokens: 4000,
        messages: [
          {
            role: 'system',
            content:
              'You are a document extraction engine for Indian business software. ' +
              'Return ONLY valid JSON matching the schema. No prose, markdown, or code fences.',
          },
          { role: 'user', content: prompt },
        ],
        response_format: { type: 'json_object' },
      }),
    });
    if (!res.ok) {
      logger.warn('LLM extraction call failed', { status: res.status, companyId });
      return null;
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content ?? null;
  } catch (err) {
    logger.warn('LLM extraction call error', { error: String(err), companyId });
    return null;
  }
}
