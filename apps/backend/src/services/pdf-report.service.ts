/**
 * BuildFlow - PDF Report Engine (12 report types).
 *
 * Uses PDFKit (no browser/Puppeteer dependency - lighter, faster).
 * Each report type:
 *   1. Project Progress Report (KPIs + task list)
 *   2. Daily Report PDF (log + photo refs)
 *   3. Invoice PDF (GST format)
 *   4. Cost Estimate PDF (cover + detail + summary)
 *   5. Estimate Comparison Report
 *   6. Estimate vs Actual Report
 *   7. Project P&L Statement
 *   8. GST Summary (GSTR-1 ready)
 *   9. TDS Report (Form 16A data)
 *  10. Resource Utilization Report
 *  11. BOQ vs Actual Comparison
 *  12. Material Price History Report
 *
 * All generators return a Promise<Buffer> so callers can stream to client
 * or enqueue via Bull (pdf queue) and upload to S3.
 */
import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma';
import {
  amountInWordsINR,
  drawInventoryDocHeader,
  drawMetaGrid,
  drawBillShipTo,
  drawGridTable,
  drawTotalsAndWords,
  drawPayToAndSignature,
  drawDeclarationFooter,
  money as invMoney,
} from './inventory-pdf-layout';
import { Decimal } from '@prisma/client/runtime/library';
import { extractBillSnapshotLines } from './bill.service';
// RPT-C3a: Import shared layout helpers from pdf-layout.ts
export {
  formatINR,
  formatPDFDate,
  ensureSpace,
  drawTableHeader,
  drawTableRow,
  drawSummaryLine,
  drawSectionHeading,
  PDF_MARGIN,
  PDF_PAGE_W,
  PDF_CONTENT_W,
  PDF_NAVY,
  PDF_AMBER,
  PDF_MUTED,
  PDF_BORDER,
  PDF_ROW_ALT,
  PDF_RED,
  PDF_GREEN,
} from './pdf-layout';
import { resolveLogoDisplayUrl } from './settings.service';

const ERP_UNAVAILABLE = 'Not available on enterprise IM branch';
function erpUnavailable(): never {
  throw new Error(ERP_UNAVAILABLE);
}

function num(d: Decimal | number | null | undefined): number {
  if (d === null || d === undefined) return 0;
  return typeof d === 'number' ? d : Number(d);
}

// ---- Page geometry ----
const PAGE_W = 595.28; // A4 portrait points
const MARGIN = 40;
const CONTENT_W = PAGE_W - MARGIN * 2;

const NAVY = '#1E3A5F';
const AMBER = '#F59E0B';
const MUTED = '#64748B';
const BORDER = '#E2E8F0';
const ROW_ALT = '#F8FAFC';

export interface PdfResult {
  buffer: Buffer;
  filename: string;
}

function newDoc(): PDFKit.PDFDocument {
  // bufferPages is required so footers/watermarks can switchToPage after content is written.
  return new PDFDocument({
    size: 'A4',
    bufferPages: true,
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
  });
}

function endBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function inr(n: number): string {
  return 'Rs ' + Math.round(n).toLocaleString('en-IN');
}

/**
 * RPT-C1: Branded header with optional company logo.
 * Renders logo image top-right if available; falls back to company name text.
 * Accent bar color adapts to company reportSettings (default amber).
 */
// RPT-C1d: drawHeader now accepts accentColor + showLogo from reportSettings
function drawHeader(
  doc: PDFKit.PDFDocument,
  title: string,
  company?: { name: string; gstin?: string | null; logoUrl?: string | null; logoBuffer?: Buffer | null; address?: string | null },
  opts?: { accentColor?: string; showLogo?: boolean },
) {
  const accentColor = opts?.accentColor ?? AMBER;
  const showLogo = opts?.showLogo !== false; // default true

  // RPT-C1d: Use accentColor from reportSettings (default amber)
  doc.rect(0, 0, PAGE_W, 6).fill(accentColor);

  // RPT-C1: Try to render company logo top-right (skip if showLogo === false)
  let logoRendered = false;
  if (showLogo && company?.logoBuffer) {
    try {
      doc.image(company.logoBuffer, PAGE_W - MARGIN - 70, 16, { fit: [70, 42], align: 'right' });
      logoRendered = true;
    } catch {
      logoRendered = false;
    }
  }

  // Company Name on the left
  doc.fillColor(NAVY).fontSize(16).font('Helvetica-Bold').text(company?.name ?? 'BuildFlow', MARGIN, 20, { width: logoRendered ? CONTENT_W - 80 : CONTENT_W });

  // Company GSTIN + address under name
  let nextY = 38;
  if (company?.gstin) {
    doc.fillColor(MUTED).fontSize(8.5).font('Helvetica').text(`GSTIN: ${company.gstin}`, MARGIN, nextY);
    nextY += 12;
  }
  if (company?.address) {
    doc.fillColor(MUTED).fontSize(8).font('Helvetica').text(company.address, MARGIN, nextY, { width: logoRendered ? CONTENT_W - 80 : 350 });
    nextY += 12;
  }

  const titleY = Math.max(nextY + 2, 64);
  doc.fillColor(NAVY).fontSize(13).font('Helvetica-Bold').text(title, MARGIN, titleY);
  const lineY = titleY + 18;
  doc.strokeColor(BORDER).lineWidth(1).moveTo(MARGIN, lineY).lineTo(PAGE_W - MARGIN, lineY).stroke();
  doc.y = lineY + 10;
}

/**
 * RPT-C1: Branded footer with company legal info + page numbers.
 * Optional custom footerText from reportSettings prepended when set.
 */
function drawFooter(
  doc: PDFKit.PDFDocument,
  company?: { name: string; address?: string | null; gstin?: string | null },
  opts?: { footerText?: string },
) {
  const pages = doc.bufferedPageRange();
  const footerCompany = company?.name ?? 'BuildFlow';
  const footerGstin = company?.gstin ? ` · GSTIN: ${company.gstin}` : '';
  const customPrefix = opts?.footerText?.trim();
  const leftIdentity = customPrefix
    ? `${customPrefix} | ${footerCompany}${footerGstin}`
    : `${footerCompany}${footerGstin}`;

  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    // Zero the bottom margin check so PDFKit never triggers an extra blank page
    const origBottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    const footerY = doc.page.height - 24;

    // Divider rule above footer
    doc.strokeColor(BORDER).lineWidth(0.5).moveTo(MARGIN, footerY - 5).lineTo(PAGE_W - MARGIN, footerY - 5).stroke();

    // Left side: Company / Custom Footer
    doc
      .fillColor(MUTED)
      .fontSize(7.5)
      .font('Helvetica')
      .text(leftIdentity, MARGIN, footerY, {
        width: CONTENT_W - 150,
        align: 'left',
        lineBreak: false,
      });

    // Right side: Page X of Y · Generated Date
    const rightText = `Page ${i + 1} of ${pages.count} · ${new Date().toLocaleDateString('en-IN')}`;
    doc
      .fillColor(MUTED)
      .fontSize(7.5)
      .font('Helvetica')
      .text(rightText, PAGE_W - MARGIN - 150, footerY, {
        width: 150,
        align: 'right',
        lineBreak: false,
      });

    doc.page.margins.bottom = origBottomMargin;
  }
}

function tableHeaders(doc: PDFKit.PDFDocument, headers: string[], widths: number[], y: number) {
  let x = MARGIN;
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#FFFFFF');
  doc.rect(MARGIN, y - 2, CONTENT_W, 18).fill(NAVY);
  headers.forEach((h, i) => {
    doc.fillColor('#FFFFFF').text(h, x + 4, y + 2, { width: widths[i], align: 'left' });
    x += widths[i];
  });
  doc.fillColor(NAVY);
  return y + 18;
}

function tableRow(
  doc: PDFKit.PDFDocument,
  values: string[],
  widths: number[],
  y: number,
  alt: boolean,
  color?: string,
): number {
  // page break
  if (y > doc.page.height - 80) {
    doc.addPage();
    y = MARGIN;
  }
  let x = MARGIN;
  const rowH = 16;
  if (alt) {
    doc.rect(MARGIN, y - 1, CONTENT_W, rowH).fill(ROW_ALT);
  }
  doc.font('Helvetica').fontSize(8).fillColor(color ?? '#0F172A');
  values.forEach((v, i) => {
    doc.text(v, x + 4, y + 2, { width: widths[i] - 6, align: 'left' });
    x += widths[i];
  });
  doc.strokeColor(BORDER).lineWidth(0.5).moveTo(MARGIN, y + rowH - 1).lineTo(PAGE_W - MARGIN, y + rowH - 1).stroke();
  return y + rowH;
}

function ensureSpace(doc: PDFKit.PDFDocument, needed: number): number {
  if (doc.y + needed > doc.page.height - 60) {
    doc.addPage();
    return MARGIN;
  }
  return doc.y;
}

function summaryLine(doc: PDFKit.PDFDocument, label: string, value: string, bold = false) {
  doc.y = ensureSpace(doc, 20);
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(10)
    .fillColor(bold ? NAVY : '#0F172A')
    .text(label, MARGIN, doc.y, { width: CONTENT_W - 160 });
  doc.text(value, PAGE_W - MARGIN - 160, doc.y, { width: 160, align: 'right' });
  doc.moveDown(0.5);
}


/**
 * RPT-C1b: Load company for PDF with resolved logo URL + report settings.
 * Centralizes the company query + logo resolution for all PDF generators.
 */
export interface PdfCompany {
  name: string;
  gstin?: string | null;
  pan?: string | null;
  address?: string | null;
  state?: string | null;
  logoUrl?: string | null;
  logoBuffer?: Buffer | null;
  reportSettings: Record<string, unknown>;
  accentColor: string;
  subscriptionPlan?: string | null;
}

/**
 * RPT-C1: Safely load image bytes as Buffer for PDFKit.
 * Supports:
 *   - Base64 data URLs (`data:image/png;base64,...`)
 *   - HTTP / HTTPS URLs (fetched with timeout)
 *   - Local filesystem paths
 */
export async function fetchLogoBuffer(urlOrPath: string | null | undefined): Promise<Buffer | null> {
  if (!urlOrPath) return null;

  // 1. Data URLs
  if (urlOrPath.startsWith('data:')) {
    const commaIndex = urlOrPath.indexOf(',');
    if (commaIndex !== -1) {
      try {
        return Buffer.from(urlOrPath.slice(commaIndex + 1), 'base64');
      } catch {
        return null;
      }
    }
  }

  // 2. HTTP / HTTPS URLs
  if (urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(urlOrPath, { signal: controller.signal });
      clearTimeout(timeout);
      if (res.ok) {
        const arrayBuf = await res.arrayBuffer();
        return Buffer.from(arrayBuf);
      }
    } catch {
      // Network fetch failed or timed out
    }
  }

  // 3. Local filesystem path fallback
  try {
    const fs = await import('fs');
    if (fs.existsSync(urlOrPath)) {
      return fs.readFileSync(urlOrPath);
    }
  } catch {
    // Filesystem read failed
  }

  return null;
}

export async function loadCompanyForPdf(companyId: string): Promise<PdfCompany> {
  const company = await prisma.company.findFirstOrThrow({
    where: { id: companyId },
    select: {
      name: true,
      gstin: true,
      pan: true,
      address: true,
      state: true,
      logoUrl: true,
      reportSettings: true,
      subscriptionPlan: true,
    },
  });
  const logoDisplayUrl = await resolveLogoDisplayUrl(companyId, company.logoUrl);
  const settings = (company.reportSettings as Record<string, unknown> | null) ?? {};
  const accentColor = (settings.accentColor as string) ?? AMBER;

  let logoBuffer: Buffer | null = null;
  if (logoDisplayUrl) {
    logoBuffer = await fetchLogoBuffer(logoDisplayUrl);
  } else if (company.logoUrl && (company.logoUrl.startsWith('data:') || company.logoUrl.startsWith('http'))) {
    logoBuffer = await fetchLogoBuffer(company.logoUrl);
  }

  return {
    name: company.name,
    gstin: company.gstin,
    pan: company.pan,
    address: company.address,
    state: company.state,
    logoUrl: logoDisplayUrl,
    logoBuffer,
    reportSettings: settings,
    accentColor,
    subscriptionPlan: company.subscriptionPlan,
  };
}

function inventoryCompanyFromPdf(company: PdfCompany) {
  const s = company.reportSettings;
  const str = (k: string) => {
    const v = s[k];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  };
  return {
    name: company.name,
    gstin: company.gstin,
    pan: company.pan,
    address: company.address,
    state: company.state,
    logoBuffer: company.logoBuffer,
    phone: str('companyPhone'),
    email: str('companyEmail'),
    fssaiLicenceNo: str('fssaiLicenceNo'),
    bankAccountNo: str('bankAccountNo'),
    bankBeneficiaryName: str('bankBeneficiaryName'),
    bankName: str('bankName'),
    bankBranch: str('bankBranch'),
    bankIfsc: str('bankIfsc'),
  };
}

function headerOptsFromCompany(company?: PdfCompany | null) {
  if (!company) return undefined;
  return {
    accentColor: company.accentColor,
    showLogo: company.reportSettings.showLogo as boolean | undefined,
  };
}

function footerOptsFromCompany(company?: PdfCompany | null) {
  const footerText = company?.reportSettings?.footerText;
  if (typeof footerText !== 'string' || !footerText.trim()) return undefined;
  return { footerText: footerText.trim() };
}

/** RPT-WM1: Centered logo watermark on every page when showWatermark is true. */
function drawBrandedWatermark(doc: PDFKit.PDFDocument, company?: PdfCompany | null) {
  if (company?.reportSettings?.showWatermark !== true) return;
  const logoBuffer = company?.logoBuffer;
  if (!logoBuffer) return;

  const pages = doc.bufferedPageRange();
  const wmSize = 300; // Increased size for bold watermark
  const pageH = doc.page.height;

  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    const origBottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    const x = (PAGE_W - wmSize) / 2;
    const y = (pageH - wmSize) / 2;
    try {
      doc.save();
      doc.opacity(0.14); // Increased opacity for distinct, professional appearance
      doc.image(logoBuffer, x, y, { fit: [wmSize, wmSize], align: 'center', valign: 'center' });
      doc.restore();
    } catch {
      doc.restore();
      // Logo watermark render failed - skip watermark for this page
    }

    doc.page.margins.bottom = origBottomMargin;
  }
}

function drawBrandedHeader(doc: PDFKit.PDFDocument, title: string, company?: PdfCompany | null) {
  drawHeader(doc, title, company ?? undefined, headerOptsFromCompany(company));
}

function drawBrandedFooter(doc: PDFKit.PDFDocument, company?: PdfCompany | null) {
  drawBrandedWatermark(doc, company);
  drawFooter(doc, company ?? undefined, footerOptsFromCompany(company));
}

// ===========================================================================
// 1. PROJECT PROGRESS REPORT
// ===========================================================================
export async function reportProjectProgress(_companyId: string, _projectId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 2. DAILY REPORT PDF
// ===========================================================================
export async function reportDailyReport(_companyId: string, _reportId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 3. INVOICE PDF (GST format)
// ===========================================================================
export async function reportInvoice(companyId: string, invoiceId: string): Promise<PdfResult> {
  const invoice = await prisma.invoice.findFirstOrThrow({
    where: { id: invoiceId, companyId },
    include: {
      project: { select: { name: true, code: true } },
      lineItems: true,
      customer: {
        select: {
          name: true,
          businessName: true,
          gstin: true,
          pan: true,
          billingAddress: true,
          shippingAddress: true,
          phone: true,
          paymentTerms: true,
        },
      },
      salesOrder: { select: { soNumber: true, orderDate: true } },
      // Linked sales returns (after Send) — credit notes reverse amount; invoice PDF lists them.
      creditNotes: {
        where: { status: { in: ['DRAFT', 'ISSUED'] } },
        orderBy: { creditDate: 'asc' },
        select: {
          creditNoteNumber: true,
          creditDate: true,
          status: true,
          total: true,
          gstAmount: true,
        },
      },
    },
  });
  const company = await loadCompanyForPdf(companyId);

  // Inventory Management System: bordered Tax Invoice template.
  if (company.subscriptionPlan === 'INVENTORY' && invoice.invoiceType === 'STANDARD') {
    return reportInventoryTaxInvoice(company, invoice);
  }

  const doc = newDoc();
  const title =
    invoice.invoiceType === 'RUNNING_ACCOUNT'
      ? 'RUNNING ACCOUNT BILL'
      : invoice.invoiceType === 'MILESTONE'
        ? 'MILESTONE INVOICE'
        : 'TAX INVOICE';
  drawBrandedHeader(doc, title, company);
  doc.fontSize(11).font('Helvetica-Bold').fillColor(NAVY).text(`Invoice #: ${invoice.invoiceNumber}`, MARGIN);
  const projectLabel =
    invoice.project.code === 'STORE' ? company?.name ?? 'Store' : invoice.project.name;
  let meta = `Date: ${invoice.invoiceDate.toISOString().slice(0, 10)} | Due: ${invoice.dueDate.toISOString().slice(0, 10)} | ${projectLabel}`;
  if (invoice.invoiceType === 'RUNNING_ACCOUNT' && invoice.raSequence) {
    meta += ` | RA Bill #${invoice.raSequence}`;
  }
  if (invoice.milestoneLabel) meta += ` | Milestone: ${invoice.milestoneLabel}`;
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(meta);
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fillColor('#0F172A').text('Bill To:', MARGIN);
  doc.font('Helvetica').text(invoice.clientName, MARGIN);
  if (invoice.clientGstin) doc.text(`GSTIN: ${invoice.clientGstin}`);
  if (invoice.clientAddress) doc.text(invoice.clientAddress);
  if (invoice.clientPhone) doc.text(`Phone: ${invoice.clientPhone}`);
  doc.moveDown(1);

  if (invoice.invoiceType === 'RUNNING_ACCOUNT') {
    const widths = [30, 150, 55, 55, 55, 55, 70];
    let y = tableHeaders(
      doc,
      ['Sr', 'Description', 'Prev Qty', 'Curr Qty', 'Cum Qty', 'Rate', 'Amount'],
      widths,
      doc.y,
    );
    invoice.lineItems.forEach((li, i) => {
      y = tableRow(
        doc,
        [
          `${i + 1}`,
          li.description,
          `${num(li.previousQty)}`,
          `${num(li.currentQty)}`,
          `${num(li.cumulativeQty)}`,
          num(li.rate).toLocaleString('en-IN'),
          num(li.certifiedAmount || li.amount).toLocaleString('en-IN'),
        ],
        widths,
        y,
        i % 2 === 1,
      );
    });
    doc.moveDown(1);
    summaryLine(doc, 'Previous Certified', inr(num(invoice.previousCertifiedTotal)));
    summaryLine(doc, 'Current Certified', inr(num(invoice.currentCertifiedTotal)));
    summaryLine(doc, 'Cumulative Certified', inr(num(invoice.cumulativeCertifiedTotal)));
    if (num(invoice.retentionPct) > 0) {
      summaryLine(doc, `Retention (${num(invoice.retentionPct)}%)`, `- ${inr(num(invoice.retentionAmount))}`);
    }
  } else {
    const useIgst = num(invoice.igstAmount) > 0 && num(invoice.cgstAmount) <= 0;
    const moneyFmt = (n: number) =>
      n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const widths = useIgst
      ? [22, 120, 52, 36, 32, 48, 32, 52, 58]
      : [20, 100, 48, 32, 30, 42, 28, 42, 28, 42, 52];
    const headers = useIgst
      ? ['Sr', 'Item & Description', 'HSN/SAC', 'Qty', 'Units', 'Rate', 'IGST%', 'IGST Amt', 'Amount']
      : ['Sr', 'Item & Description', 'HSN/SAC', 'Qty', 'Units', 'Rate', 'CGST%', 'CGST Amt', 'SGST%', 'SGST Amt', 'Amount'];
    let y = tableHeaders(doc, headers, widths, doc.y);
    invoice.lineItems.forEach((li, i) => {
      const taxable = num(li.amount);
      const gstRate = num(li.gstRate);
      const half = gstRate / 2;
      const cgstAmt = useIgst ? 0 : (taxable * half) / 100;
      const sgstAmt = useIgst ? 0 : (taxable * half) / 100;
      const igstAmt = useIgst ? (taxable * gstRate) / 100 : 0;
      const values = useIgst
        ? [
            `${i + 1}`,
            li.description,
            li.hsnSacCode ?? '',
            moneyFmt(num(li.quantity)),
            li.unit ?? '',
            moneyFmt(num(li.rate)),
            gstRate ? String(gstRate) : '',
            moneyFmt(igstAmt),
            moneyFmt(taxable),
          ]
        : [
            `${i + 1}`,
            li.description,
            li.hsnSacCode ?? '',
            moneyFmt(num(li.quantity)),
            li.unit ?? '',
            moneyFmt(num(li.rate)),
            gstRate ? String(half) : '',
            moneyFmt(cgstAmt),
            gstRate ? String(half) : '',
            moneyFmt(sgstAmt),
            moneyFmt(taxable),
          ];
      y = tableRow(doc, values, widths, y, i % 2 === 1);
    });
    doc.moveDown(1);
  }
  summaryLine(doc, 'Subtotal', inr(num(invoice.subtotal)));
  if (num(invoice.discountAmount) > 0) {
    const pct = num(invoice.discountPct);
    summaryLine(
      doc,
      pct > 0 ? `Discount (${pct}%)` : 'Discount',
      `- ${inr(num(invoice.discountAmount))}`,
    );
  }
  if (num(invoice.cgstAmount) > 0) summaryLine(doc, 'CGST', inr(num(invoice.cgstAmount)));
  if (num(invoice.sgstAmount) > 0) summaryLine(doc, 'SGST', inr(num(invoice.sgstAmount)));
  if (num(invoice.igstAmount) > 0) summaryLine(doc, 'IGST', inr(num(invoice.igstAmount)));
  if (num(invoice.tdsAmount) > 0) summaryLine(doc, 'TDS (-)', `- ${inr(num(invoice.tdsAmount))}`);
  doc.strokeColor(NAVY).lineWidth(1.5).moveTo(MARGIN, doc.y).lineTo(PAGE_W - MARGIN, doc.y).stroke();
  summaryLine(doc, 'NET PAYABLE', inr(num(invoice.total)), true);
  const linkedCredits = (invoice.creditNotes ?? []) as Array<{
    creditNoteNumber: string;
    creditDate: Date;
    status: string;
    total: Decimal | number;
    gstAmount: Decimal | number;
  }>;
  if (linkedCredits.length > 0) {
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('Credit notes (returns after filing)', MARGIN);
    doc.font('Helvetica').fontSize(9).fillColor('#0F172A');
    let creditsTotal = 0;
    for (const cn of linkedCredits) {
      const cnTotal = num(cn.total);
      creditsTotal += cnTotal;
      doc.text(
        `${cn.creditNoteNumber} · ${cn.creditDate.toISOString().slice(0, 10)} · ${cn.status} · ${inr(cnTotal)}`,
        MARGIN,
      );
    }
    summaryLine(doc, 'Less credit notes', `- ${inr(creditsTotal)}`);
    summaryLine(doc, 'Net after returns', inr(num(invoice.total) - creditsTotal), true);
  }
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(8).fillColor(MUTED).text('This is a computer-generated invoice.', MARGIN, doc.y, { align: 'center', width: CONTENT_W });

  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: `invoice-${invoice.invoiceNumber}.pdf` };
}

async function reportInventoryTaxInvoice(
  company: PdfCompany,
  // Prisma Decimal fields + includes — keep loose for PDF formatting helpers.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  invoice: any,
): Promise<PdfResult> {
  const invCompany = inventoryCompanyFromPdf(company);
  const doc = newDoc();
  let y = drawInventoryDocHeader(doc, 'TAX INVOICE', invCompany);

  const leftMeta = [
    { label: 'Invoice No', value: invoice.invoiceNumber },
    { label: 'Invoice Date', value: invoice.invoiceDate.toISOString().slice(0, 10) },
    { label: 'Terms', value: invoice.customer?.paymentTerms },
  ];
  const rightMeta = [
    { label: 'Place Of Supply', value: invoice.clientState || company.state },
    {
      label: 'Purchase Order No',
      value: invoice.salesOrder?.soNumber,
    },
    {
      label: 'Purchase Order Date',
      value: invoice.salesOrder?.orderDate
        ? invoice.salesOrder.orderDate.toISOString().slice(0, 10)
        : null,
    },
    { label: 'FSSAI Licence No', value: invCompany.fssaiLicenceNo },
  ];
  y = drawMetaGrid(doc, y, leftMeta, rightMeta);

  const billName = invoice.customer?.businessName || invoice.customer?.name || invoice.clientName;
  const billTo = {
    name: billName,
    address: invoice.customer?.billingAddress || invoice.clientAddress,
    gstin: invoice.customer?.gstin || invoice.clientGstin,
    pan: invoice.customer?.pan ?? null,
    phone: invoice.customer?.phone || invoice.clientPhone,
  };
  const shipTo = {
    name: billName,
    address: invoice.customer?.shippingAddress || invoice.customer?.billingAddress || invoice.clientAddress,
    gstin: invoice.customer?.gstin || invoice.clientGstin,
    pan: invoice.customer?.pan ?? null,
    phone: invoice.customer?.phone || invoice.clientPhone,
  };
  y = drawBillShipTo(doc, y, billTo, shipTo);

  const useIgst = num(invoice.igstAmount) > 0 && num(invoice.cgstAmount) <= 0;
  // Column widths must sum to CONTENT_W so vertical rules align with outer boxes.
  const cols = useIgst
    ? [
        { title: 'SR No', width: 28, align: 'center' as const },
        { title: 'Item & Description', width: 178 },
        { title: 'HSN/SAC', width: 48, align: 'center' as const },
        { title: 'Qty', width: 36, align: 'right' as const },
        { title: 'Units', width: 32, align: 'center' as const },
        { title: 'Rate', width: 48, align: 'right' as const },
        { title: 'IGST %', width: 36, align: 'right' as const },
        { title: 'IGST Amt', width: 52, align: 'right' as const },
        { title: 'Amount', width: 57, align: 'right' as const },
      ]
    : [
        { title: 'SR No', width: 24, align: 'center' as const },
        { title: 'Item & Description', width: 140 },
        { title: 'HSN/SAC', width: 42, align: 'center' as const },
        { title: 'Qty', width: 32, align: 'right' as const },
        { title: 'Units', width: 30, align: 'center' as const },
        { title: 'Rate', width: 42, align: 'right' as const },
        { title: 'CGST %', width: 34, align: 'right' as const },
        { title: 'CGST Amt', width: 44, align: 'right' as const },
        { title: 'SGST %', width: 34, align: 'right' as const },
        { title: 'SGST Amt', width: 44, align: 'right' as const },
        { title: 'Amount', width: 49, align: 'right' as const },
      ];

  const rows = invoice.lineItems.map((li: any, i: number) => {
    const taxable = num(li.amount);
    const gstRate = num(li.gstRate);
    const half = gstRate / 2;
    const cgstAmt = useIgst ? 0 : (taxable * half) / 100;
    const sgstAmt = useIgst ? 0 : (taxable * half) / 100;
    const igstAmt = useIgst ? (taxable * gstRate) / 100 : 0;
    if (useIgst) {
      return [
        `${i + 1}`,
        li.description,
        li.hsnSacCode ?? '',
        invMoney(num(li.quantity)),
        li.unit ?? '',
        invMoney(num(li.rate)),
        gstRate ? String(gstRate) : '',
        invMoney(igstAmt),
        invMoney(taxable),
      ];
    }
    return [
      `${i + 1}`,
      li.description,
      li.hsnSacCode ?? '',
      invMoney(num(li.quantity)),
      li.unit ?? '',
      invMoney(num(li.rate)),
      gstRate ? String(half) : '',
      invMoney(cgstAmt),
      gstRate ? String(half) : '',
      invMoney(sgstAmt),
      invMoney(taxable),
    ];
  });
  y = drawGridTable(doc, y, cols, rows, {
    startX: MARGIN,
    wrapColIndex: 1,
    minRowH: 26,
  });

  const totalLines: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Sub Total', value: `₹ ${invMoney(num(invoice.subtotal))}` },
  ];
  if (num(invoice.discountAmount) > 0) {
    const pct = num(invoice.discountPct);
    totalLines.push({
      label: pct > 0 ? `Discount (${pct}%)` : 'Discount',
      value: `- ₹ ${invMoney(num(invoice.discountAmount))}`,
    });
  }
  if (num(invoice.cgstAmount) > 0) totalLines.push({ label: 'CGST', value: `₹ ${invMoney(num(invoice.cgstAmount))}` });
  if (num(invoice.sgstAmount) > 0) totalLines.push({ label: 'SGST', value: `₹ ${invMoney(num(invoice.sgstAmount))}` });
  if (num(invoice.igstAmount) > 0) totalLines.push({ label: 'IGST', value: `₹ ${invMoney(num(invoice.igstAmount))}` });
  if (num(invoice.tdsAmount) > 0) totalLines.push({ label: 'TDS (-)', value: `- ₹ ${invMoney(num(invoice.tdsAmount))}` });
  totalLines.push({ label: 'Total', value: `₹ ${invMoney(num(invoice.total))}`, bold: true });

  const linkedCredits = (invoice.creditNotes ?? []) as Array<{
    creditNoteNumber: string;
    creditDate: Date;
    status: string;
    total: Decimal | number;
  }>;
  let netAfterReturns = num(invoice.total);
  if (linkedCredits.length > 0) {
    let creditsTotal = 0;
    for (const cn of linkedCredits) {
      const cnTotal = num(cn.total);
      creditsTotal += cnTotal;
      totalLines.push({
        label: `Credit note ${cn.creditNoteNumber} (${cn.creditDate.toISOString().slice(0, 10)})`,
        value: `- ₹ ${invMoney(cnTotal)}`,
      });
    }
    netAfterReturns = round2Pdf(num(invoice.total) - creditsTotal);
    totalLines.push({ label: 'Net after returns', value: `₹ ${invMoney(netAfterReturns)}`, bold: true });
  }

  y = drawTotalsAndWords(doc, y, {
    amountWords: amountInWordsINR(netAfterReturns),
    lines: totalLines,
  });
  y = drawPayToAndSignature(doc, y, invCompany);
  drawDeclarationFooter(doc, y, invCompany);

  return { buffer: await endBuffer(doc), filename: `invoice-${invoice.invoiceNumber}.pdf` };
}

function round2Pdf(n: number) {
  return Math.round(n * 100) / 100;
}

/**
 * Credit note PDF — issued after a filed invoice return (GOOD restock / DAMAGED scrap).
 */
export async function reportCreditNote(companyId: string, creditNoteId: string): Promise<PdfResult> {
  const cn = await prisma.creditNote.findFirstOrThrow({
    where: { id: creditNoteId, companyId },
    include: {
      lines: true,
      invoice: { select: { invoiceNumber: true, invoiceDate: true } },
      customer: {
        select: {
          name: true,
          businessName: true,
          gstin: true,
          pan: true,
          billingAddress: true,
          phone: true,
        },
      },
      salesReturn: { select: { returnNumber: true, reason: true } },
    },
  });
  const company = await loadCompanyForPdf(companyId);
  const useIgst = num(cn.igstAmount) > 0 && num(cn.cgstAmount) <= 0;

  if (company.subscriptionPlan === 'INVENTORY') {
    const invCompany = inventoryCompanyFromPdf(company);
    const doc = newDoc();
    let y = drawInventoryDocHeader(doc, 'CREDIT NOTE', invCompany);
    y = drawMetaGrid(
      doc,
      y,
      [
        { label: 'Credit Note No', value: cn.creditNoteNumber },
        { label: 'Credit Date', value: cn.creditDate.toISOString().slice(0, 10) },
        { label: 'Status', value: cn.status },
      ],
      [
        { label: 'Against Invoice', value: cn.invoice?.invoiceNumber },
        { label: 'Invoice Date', value: cn.invoice?.invoiceDate?.toISOString().slice(0, 10) },
        { label: 'Sales Return', value: cn.salesReturn?.returnNumber },
      ],
    );
    const partyName = cn.customer?.businessName || cn.customer?.name || cn.customerName;
    y = drawBillShipTo(
      doc,
      y,
      {
        name: partyName,
        address: cn.customer?.billingAddress,
        gstin: cn.customer?.gstin,
        pan: cn.customer?.pan,
        phone: cn.customer?.phone,
      },
      null,
    );
    const cols = useIgst
      ? [
          { title: 'SR No', width: 28, align: 'center' as const },
          { title: 'Item & Description', width: 178 },
          { title: 'HSN/SAC', width: 48, align: 'center' as const },
          { title: 'Qty', width: 36, align: 'right' as const },
          { title: 'Units', width: 32, align: 'center' as const },
          { title: 'Rate', width: 48, align: 'right' as const },
          { title: 'IGST %', width: 36, align: 'right' as const },
          { title: 'IGST Amt', width: 52, align: 'right' as const },
          { title: 'Amount', width: 57, align: 'right' as const },
        ]
      : [
          { title: 'SR No', width: 24, align: 'center' as const },
          { title: 'Item & Description', width: 140 },
          { title: 'HSN/SAC', width: 42, align: 'center' as const },
          { title: 'Qty', width: 32, align: 'right' as const },
          { title: 'Units', width: 30, align: 'center' as const },
          { title: 'Rate', width: 42, align: 'right' as const },
          { title: 'CGST %', width: 34, align: 'right' as const },
          { title: 'CGST Amt', width: 44, align: 'right' as const },
          { title: 'SGST %', width: 34, align: 'right' as const },
          { title: 'SGST Amt', width: 44, align: 'right' as const },
          { title: 'Amount', width: 49, align: 'right' as const },
        ];
    const rows = cn.lines.map((li, i) => {
      const taxable = num(li.amount);
      const gstRate = num(li.gstRate);
      const half = gstRate / 2;
      const cgstAmt = useIgst ? 0 : (taxable * half) / 100;
      const sgstAmt = useIgst ? 0 : (taxable * half) / 100;
      const igstAmt = useIgst ? (taxable * gstRate) / 100 : 0;
      if (useIgst) {
        return [
          `${i + 1}`,
          li.description,
          li.hsnSacCode ?? '',
          invMoney(num(li.quantity)),
          li.unit,
          invMoney(num(li.rate)),
          gstRate ? String(gstRate) : '',
          invMoney(igstAmt),
          invMoney(taxable),
        ];
      }
      return [
        `${i + 1}`,
        li.description,
        li.hsnSacCode ?? '',
        invMoney(num(li.quantity)),
        li.unit,
        invMoney(num(li.rate)),
        gstRate ? String(half) : '',
        invMoney(cgstAmt),
        gstRate ? String(half) : '',
        invMoney(sgstAmt),
        invMoney(taxable),
      ];
    });
    y = drawGridTable(doc, y, cols, rows, { startX: MARGIN, wrapColIndex: 1, minRowH: 26 });
    const totalLines: Array<{ label: string; value: string; bold?: boolean }> = [
      { label: 'Sub Total', value: `₹ ${invMoney(num(cn.subtotal))}` },
    ];
    if (num(cn.cgstAmount) > 0) totalLines.push({ label: 'CGST', value: `₹ ${invMoney(num(cn.cgstAmount))}` });
    if (num(cn.sgstAmount) > 0) totalLines.push({ label: 'SGST', value: `₹ ${invMoney(num(cn.sgstAmount))}` });
    if (num(cn.igstAmount) > 0) totalLines.push({ label: 'IGST', value: `₹ ${invMoney(num(cn.igstAmount))}` });
    if (num(cn.gstAmount) > 0 && num(cn.cgstAmount) <= 0 && num(cn.igstAmount) <= 0) {
      totalLines.push({ label: 'GST', value: `₹ ${invMoney(num(cn.gstAmount))}` });
    }
    totalLines.push({ label: 'Credit Total', value: `₹ ${invMoney(num(cn.total))}`, bold: true });
    if (cn.salesReturn?.reason) {
      totalLines.push({ label: 'Return reason', value: cn.salesReturn.reason });
    }
    y = drawTotalsAndWords(doc, y, {
      amountWords: amountInWordsINR(num(cn.total)),
      lines: totalLines,
    });
    y = drawPayToAndSignature(doc, y, invCompany);
    drawDeclarationFooter(doc, y, invCompany);
    return { buffer: await endBuffer(doc), filename: `credit-note-${cn.creditNoteNumber}.pdf` };
  }

  const doc = newDoc();
  drawBrandedHeader(doc, 'CREDIT NOTE', company);
  doc.fontSize(11).font('Helvetica-Bold').fillColor(NAVY).text(`Credit Note #: ${cn.creditNoteNumber}`, MARGIN);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(MUTED)
    .text(
      `Date: ${cn.creditDate.toISOString().slice(0, 10)} | Against: ${cn.invoice?.invoiceNumber ?? '—'} | Status: ${cn.status}`,
    );
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fillColor('#0F172A').text('Customer:', MARGIN);
  doc.font('Helvetica').text(cn.customerName, MARGIN);
  doc.moveDown(1);
  const widths = [30, 200, 50, 50, 70, 70];
  let y = tableHeaders(doc, ['Sr', 'Description', 'Qty', 'Unit', 'Rate', 'Amount'], widths, doc.y);
  cn.lines.forEach((li, i) => {
    y = tableRow(
      doc,
      [
        `${i + 1}`,
        li.description,
        `${num(li.quantity)}`,
        li.unit,
        num(li.rate).toLocaleString('en-IN'),
        num(li.amount).toLocaleString('en-IN'),
      ],
      widths,
      y,
      i % 2 === 1,
    );
  });
  doc.moveDown(1);
  summaryLine(doc, 'Subtotal', inr(num(cn.subtotal)));
  if (num(cn.cgstAmount) > 0) summaryLine(doc, 'CGST', inr(num(cn.cgstAmount)));
  if (num(cn.sgstAmount) > 0) summaryLine(doc, 'SGST', inr(num(cn.sgstAmount)));
  if (num(cn.igstAmount) > 0) summaryLine(doc, 'IGST', inr(num(cn.igstAmount)));
  summaryLine(doc, 'CREDIT TOTAL', inr(num(cn.total)), true);
  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: `credit-note-${cn.creditNoteNumber}.pdf` };
}

export async function reportDebitNote(companyId: string, debitNoteId: string): Promise<PdfResult> {
  const dn = await prisma.debitNote.findFirstOrThrow({
    where: { id: debitNoteId, companyId },
    include: {
      lines: true,
      bill: { select: { billNumber: true, billDate: true } },
      vendor: {
        select: { name: true, gstin: true, pan: true, billingAddress: true, phone: true },
      },
      purchaseReturn: { select: { returnNumber: true, reason: true } },
    },
  });
  const company = await loadCompanyForPdf(companyId);
  const useIgst = num(dn.igstAmount) > 0 && num(dn.cgstAmount) <= 0;

  if (company.subscriptionPlan === 'INVENTORY') {
    const invCompany = inventoryCompanyFromPdf(company);
    const doc = newDoc();
    let y = drawInventoryDocHeader(doc, 'DEBIT NOTE', invCompany);
    y = drawMetaGrid(
      doc,
      y,
      [
        { label: 'Debit Note No', value: dn.debitNoteNumber },
        { label: 'Debit Date', value: dn.debitDate.toISOString().slice(0, 10) },
        { label: 'Status', value: dn.status },
      ],
      [
        { label: 'Against Bill', value: dn.bill?.billNumber },
        { label: 'Bill Date', value: dn.bill?.billDate?.toISOString().slice(0, 10) },
        { label: 'Purchase Return', value: dn.purchaseReturn?.returnNumber },
      ],
    );
    y = drawBillShipTo(
      doc,
      y,
      {
        name: dn.vendor?.name || dn.vendorName,
        address: dn.vendor?.billingAddress,
        gstin: dn.vendor?.gstin,
        pan: dn.vendor?.pan,
        phone: dn.vendor?.phone,
      },
      null,
    );
    const cols = [
      { title: 'SR No', width: 40, align: 'center' as const },
      { title: 'Item & Description', width: 220 },
      { title: 'HSN/SAC', width: 55, align: 'center' as const },
      { title: 'Qty', width: 50, align: 'right' as const },
      { title: 'Units', width: 45, align: 'center' as const },
      { title: 'Rate', width: 55, align: 'right' as const },
      { title: 'Amount', width: 50, align: 'right' as const },
    ];
    const rows = dn.lines.map((li, i) => [
      `${i + 1}`,
      li.description,
      li.hsnSacCode ?? '',
      invMoney(num(li.quantity)),
      li.unit,
      invMoney(num(li.rate)),
      invMoney(num(li.amount)),
    ]);
    y = drawGridTable(doc, y, cols, rows, { startX: MARGIN, wrapColIndex: 1, minRowH: 26 });
    const totalLines: Array<{ label: string; value: string; bold?: boolean }> = [
      { label: 'Sub Total', value: `₹ ${invMoney(num(dn.subtotal))}` },
    ];
    if (num(dn.cgstAmount) > 0) totalLines.push({ label: 'CGST', value: `₹ ${invMoney(num(dn.cgstAmount))}` });
    if (num(dn.sgstAmount) > 0) totalLines.push({ label: 'SGST', value: `₹ ${invMoney(num(dn.sgstAmount))}` });
    if (num(dn.igstAmount) > 0) totalLines.push({ label: 'IGST', value: `₹ ${invMoney(num(dn.igstAmount))}` });
    if (!useIgst && num(dn.gstAmount) > 0 && num(dn.cgstAmount) <= 0) {
      totalLines.push({ label: 'GST', value: `₹ ${invMoney(num(dn.gstAmount))}` });
    }
    totalLines.push({ label: 'Debit Total', value: `₹ ${invMoney(num(dn.total))}`, bold: true });
    y = drawTotalsAndWords(doc, y, {
      amountWords: amountInWordsINR(num(dn.total)),
      lines: totalLines,
    });
    y = drawPayToAndSignature(doc, y, invCompany);
    drawDeclarationFooter(doc, y, invCompany);
    return { buffer: await endBuffer(doc), filename: `debit-note-${dn.debitNoteNumber}.pdf` };
  }

  const doc = newDoc();
  drawBrandedHeader(doc, 'DEBIT NOTE', company);
  doc.fontSize(11).font('Helvetica-Bold').fillColor(NAVY).text(`Debit Note #: ${dn.debitNoteNumber}`, MARGIN);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(MUTED)
    .text(`Date: ${dn.debitDate.toISOString().slice(0, 10)} | Against bill: ${dn.bill?.billNumber ?? '—'} | Vendor: ${dn.vendorName}`);
  doc.moveDown(1);
  const widths = [30, 200, 50, 50, 70, 70];
  let y = tableHeaders(doc, ['Sr', 'Description', 'Qty', 'Unit', 'Rate', 'Amount'], widths, doc.y);
  dn.lines.forEach((li, i) => {
    y = tableRow(
      doc,
      [
        `${i + 1}`,
        li.description,
        `${num(li.quantity)}`,
        li.unit,
        num(li.rate).toLocaleString('en-IN'),
        num(li.amount).toLocaleString('en-IN'),
      ],
      widths,
      y,
      i % 2 === 1,
    );
  });
  doc.moveDown(1);
  summaryLine(doc, 'Subtotal', inr(num(dn.subtotal)));
  summaryLine(doc, 'DEBIT TOTAL', inr(num(dn.total)), true);
  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: `debit-note-${dn.debitNoteNumber}.pdf` };
}

// ===========================================================================
// 3b. INVENTORY DOCUMENT PDFs (INVENTORY_HORIZONTAL_PLATFORM Phase 9.3)
//     Sales Order / Delivery Challan / Goods Receipt - same PDF pipeline.
// ===========================================================================

export async function reportSalesOrder(companyId: string, salesOrderId: string): Promise<PdfResult> {
  const so = await prisma.salesOrder.findFirstOrThrow({
    where: { id: salesOrderId, companyId },
    include: {
      lines: true,
      customer: {
        select: {
          name: true,
          businessName: true,
          gstin: true,
          pan: true,
          billingAddress: true,
          shippingAddress: true,
          phone: true,
          paymentTerms: true,
        },
      },
    },
  });
  const company = await loadCompanyForPdf(companyId);

  if (company.subscriptionPlan === 'INVENTORY') {
    const invCompany = inventoryCompanyFromPdf(company);
    const doc = newDoc();
    let y = drawInventoryDocHeader(doc, 'SALES ORDER', invCompany);
    y = drawMetaGrid(
      doc,
      y,
      [
        { label: 'SO No', value: so.soNumber },
        { label: 'Order Date', value: so.orderDate.toISOString().slice(0, 10) },
        { label: 'Terms', value: so.customer?.paymentTerms },
      ],
      [{ label: 'Status', value: so.status }],
    );
    const partyName = so.customer?.businessName || so.customer?.name || so.customerName;
    y = drawBillShipTo(
      doc,
      y,
      {
        name: partyName,
        address: so.customer?.billingAddress,
        gstin: so.customer?.gstin,
        pan: so.customer?.pan,
        phone: so.customer?.phone,
      },
      {
        name: partyName,
        address: so.customer?.shippingAddress || so.customer?.billingAddress,
        gstin: so.customer?.gstin,
        pan: so.customer?.pan,
        phone: so.customer?.phone,
      },
    );
    const cols = [
      { title: 'SR No', width: 36, align: 'center' as const },
      { title: 'Item & Description', width: 243 },
      { title: 'Qty', width: 50, align: 'right' as const },
      { title: 'Units', width: 44, align: 'center' as const },
      { title: 'Rate', width: 70, align: 'right' as const },
      { title: 'Amount', width: 72, align: 'right' as const },
    ];
    const rows = so.lines.map((li, i) => [
      `${i + 1}`,
      li.itemName,
      invMoney(num(li.quantity)),
      li.unit,
      invMoney(num(li.rate)),
      invMoney(num(li.amount)),
    ]);
    y = drawGridTable(doc, y, cols, rows);
    const totalLines: Array<{ label: string; value: string; bold?: boolean }> = [
      { label: 'Sub Total', value: `₹ ${invMoney(num(so.subtotal))}` },
    ];
    if (num(so.gstAmount) > 0) totalLines.push({ label: 'GST', value: `₹ ${invMoney(num(so.gstAmount))}` });
    totalLines.push({ label: 'Total', value: `₹ ${invMoney(num(so.total))}`, bold: true });
    y = drawTotalsAndWords(doc, y, { amountWords: amountInWordsINR(num(so.total)), lines: totalLines });
    y = drawPayToAndSignature(doc, y, invCompany);
    drawDeclarationFooter(doc, y, invCompany);
    return { buffer: await endBuffer(doc), filename: `sales-order-${so.soNumber}.pdf` };
  }

  const doc = newDoc();
  drawBrandedHeader(doc, 'SALES ORDER', company);
  doc.fontSize(11).font('Helvetica-Bold').fillColor(NAVY).text(`Sales Order #: ${so.soNumber}`, MARGIN);
  const meta = `Date: ${so.orderDate.toISOString().slice(0, 10)} | Customer: ${so.customer?.name ?? so.customerName}`;
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(meta);
  doc.moveDown(0.5);
  if (so.customer?.gstin) {
    doc.font('Helvetica-Bold').fillColor('#0F172A').text('Bill To:', MARGIN);
    doc.font('Helvetica').text(so.customer.name, MARGIN);
    doc.text(`GSTIN: ${so.customer.gstin}`);
    doc.moveDown(1);
  }

  const widths = [40, 200, 70, 70, 90, 90];
  let y = tableHeaders(doc, ['Sr', 'Description', 'HSN', 'Qty', 'Rate (Rs)', 'Amount (Rs)'], widths, doc.y);
  so.lines.forEach((li, i) => {
    y = tableRow(
      doc,
      [
        `${i + 1}`,
        li.itemName,
        '',
        `${num(li.quantity)} ${li.unit}`,
        num(li.rate).toLocaleString('en-IN'),
        num(li.amount).toLocaleString('en-IN'),
      ],
      widths,
      y,
      i % 2 === 1,
    );
  });
  doc.moveDown(1);
  summaryLine(doc, 'Subtotal', inr(num(so.subtotal)));
  summaryLine(doc, 'GST', inr(num(so.gstAmount)));
  doc.strokeColor(NAVY).lineWidth(1.5).moveTo(MARGIN, doc.y).lineTo(PAGE_W - MARGIN, doc.y).stroke();
  summaryLine(doc, 'TOTAL', inr(num(so.total)), true);
  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: `sales-order-${so.soNumber}.pdf` };
}

export async function reportQuote(companyId: string, quoteId: string): Promise<PdfResult> {
  const quote = await prisma.quote.findFirstOrThrow({
    where: { id: quoteId, companyId },
    include: {
      lines: true,
      customer: {
        select: {
          name: true,
          businessName: true,
          gstin: true,
          pan: true,
          billingAddress: true,
          shippingAddress: true,
          phone: true,
          paymentTerms: true,
        },
      },
    },
  });
  const company = await loadCompanyForPdf(companyId);

  if (company.subscriptionPlan === 'INVENTORY') {
    const invCompany = inventoryCompanyFromPdf(company);
    const doc = newDoc();
    let y = drawInventoryDocHeader(doc, 'QUOTATION', invCompany);
    y = drawMetaGrid(
      doc,
      y,
      [
        { label: 'Quote No', value: quote.quoteNumber },
        { label: 'Quote Date', value: quote.quoteDate.toISOString().slice(0, 10) },
        {
          label: 'Valid Until',
          value: quote.validUntil ? quote.validUntil.toISOString().slice(0, 10) : null,
        },
        { label: 'Terms', value: quote.customer?.paymentTerms },
      ],
      [{ label: 'Reference', value: quote.notes }],
    );
    const partyName = quote.customer?.businessName || quote.customer?.name || quote.customerName;
    y = drawBillShipTo(
      doc,
      y,
      {
        name: partyName,
        address: quote.customer?.billingAddress,
        gstin: quote.customer?.gstin,
        pan: quote.customer?.pan,
        phone: quote.customer?.phone,
      },
      {
        name: partyName,
        address: quote.customer?.shippingAddress || quote.customer?.billingAddress,
        gstin: quote.customer?.gstin,
        pan: quote.customer?.pan,
        phone: quote.customer?.phone,
      },
    );
    const cols = [
      { title: 'SR No', width: 36, align: 'center' as const },
      { title: 'Item & Description', width: 243 },
      { title: 'Qty', width: 50, align: 'right' as const },
      { title: 'Units', width: 44, align: 'center' as const },
      { title: 'Rate', width: 70, align: 'right' as const },
      { title: 'Amount', width: 72, align: 'right' as const },
    ];
    const rows = quote.lines.map((li, i) => [
      `${i + 1}`,
      li.itemName,
      invMoney(num(li.quantity)),
      li.unit,
      invMoney(num(li.rate)),
      invMoney(num(li.amount)),
    ]);
    y = drawGridTable(doc, y, cols, rows);
    const totalLines: Array<{ label: string; value: string; bold?: boolean }> = [
      { label: 'Sub Total', value: `₹ ${invMoney(num(quote.subtotal))}` },
    ];
    if (num(quote.gstAmount) > 0) totalLines.push({ label: 'GST', value: `₹ ${invMoney(num(quote.gstAmount))}` });
    totalLines.push({ label: 'Total', value: `₹ ${invMoney(num(quote.total))}`, bold: true });
    y = drawTotalsAndWords(doc, y, { amountWords: amountInWordsINR(num(quote.total)), lines: totalLines });
    y = drawPayToAndSignature(doc, y, invCompany);
    drawDeclarationFooter(doc, y, invCompany);
    return { buffer: await endBuffer(doc), filename: `quote-${quote.quoteNumber}.pdf` };
  }

  const doc = newDoc();
  drawBrandedHeader(doc, 'EVENT & CLIENT ESTIMATE / QUOTATION', company);
  doc.fontSize(11).font('Helvetica-Bold').fillColor(NAVY).text(`Quote #: ${quote.quoteNumber}`, MARGIN);
  const meta = `Date: ${quote.quoteDate.toISOString().slice(0, 10)}${quote.validUntil ? ` | Valid Until: ${quote.validUntil.toISOString().slice(0, 10)}` : ''} | Customer: ${quote.customer?.name ?? quote.customerName}`;
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(meta);
  if (quote.notes) {
    doc.moveDown(0.3);
    doc.fontSize(9).font('Helvetica-Oblique').fillColor('#334155').text(`Event / Reference: ${quote.notes}`);
  }
  doc.moveDown(0.5);
  if (quote.customer?.gstin) {
    doc.font('Helvetica-Bold').fillColor('#0F172A').text('Quoted To:', MARGIN);
    doc.font('Helvetica').text(quote.customer.name, MARGIN);
    doc.text(`GSTIN: ${quote.customer.gstin}`);
    doc.moveDown(1);
  }

  const widths = [40, 200, 70, 70, 90, 90];
  let y = tableHeaders(doc, ['Sr', 'Item Description', 'Unit', 'Qty', 'Rate (Rs)', 'Amount (Rs)'], widths, doc.y);
  quote.lines.forEach((li, i) => {
    y = tableRow(
      doc,
      [
        `${i + 1}`,
        li.itemName,
        li.unit,
        `${num(li.quantity)}`,
        num(li.rate).toLocaleString('en-IN'),
        num(li.amount).toLocaleString('en-IN'),
      ],
      widths,
      y,
      i % 2 === 1,
    );
  });
  doc.moveDown(1);
  summaryLine(doc, 'Subtotal', inr(num(quote.subtotal)));
  summaryLine(doc, 'GST', inr(num(quote.gstAmount)));
  doc.strokeColor(NAVY).lineWidth(1.5).moveTo(MARGIN, doc.y).lineTo(PAGE_W - MARGIN, doc.y).stroke();
  summaryLine(doc, 'ESTIMATED TOTAL', inr(num(quote.total)), true);
  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: `quote-${quote.quoteNumber}.pdf` };
}

export async function reportDeliveryChallan(companyId: string, dcId: string): Promise<PdfResult> {
  const dc = await prisma.deliveryChallan.findFirstOrThrow({
    where: { id: dcId, companyId },
    include: {
      lines: true,
      customer: {
        select: {
          name: true,
          businessName: true,
          gstin: true,
          pan: true,
          billingAddress: true,
          shippingAddress: true,
          phone: true,
        },
      },
    },
  });
  const company = await loadCompanyForPdf(companyId);

  if (company.subscriptionPlan === 'INVENTORY') {
    const invCompany = inventoryCompanyFromPdf(company);
    const doc = newDoc();
    let y = drawInventoryDocHeader(doc, 'DELIVERY CHALLAN', invCompany);
    y = drawMetaGrid(
      doc,
      y,
      [
        { label: 'Challan No', value: dc.dcNumber },
        { label: 'Date', value: dc.createdAt.toISOString().slice(0, 10) },
      ],
      [{ label: 'Status', value: dc.status }],
    );
    const partyName = dc.customer?.businessName || dc.customer?.name || dc.customerName;
    y = drawBillShipTo(
      doc,
      y,
      {
        name: partyName,
        address: dc.customer?.billingAddress,
        gstin: dc.customer?.gstin,
        pan: dc.customer?.pan,
        phone: dc.customer?.phone,
      },
      {
        name: partyName,
        address: dc.customer?.shippingAddress || dc.customer?.billingAddress,
        gstin: dc.customer?.gstin,
        pan: dc.customer?.pan,
        phone: dc.customer?.phone,
      },
    );
    const cols = [
      { title: 'SR No', width: 40, align: 'center' as const },
      { title: 'Item & Description', width: 273 },
      { title: 'Qty', width: 60, align: 'right' as const },
      { title: 'Units', width: 50, align: 'center' as const },
      { title: 'Rate', width: 92, align: 'right' as const },
    ];
    const rows = dc.lines.map((li, i) => [
      `${i + 1}`,
      li.batchCode ? `${li.itemName} (${li.batchCode})` : li.itemName,
      invMoney(num(li.quantity)),
      li.unit,
      invMoney(num(li.rate)),
    ]);
    y = drawGridTable(doc, y, cols, rows);
    y = drawPayToAndSignature(doc, y + 4, invCompany);
    drawDeclarationFooter(doc, y, invCompany);
    return { buffer: await endBuffer(doc), filename: `delivery-challan-${dc.dcNumber}.pdf` };
  }

  const doc = newDoc();
  drawBrandedHeader(doc, 'DELIVERY CHALLAN', company);
  doc.fontSize(11).font('Helvetica-Bold').fillColor(NAVY).text(`Challan #: ${dc.dcNumber}`, MARGIN);
  const meta = `Status: ${dc.status} | Date: ${dc.createdAt.toISOString().slice(0, 10)} | Customer: ${dc.customer?.name ?? dc.customerName}`;
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(meta);
  doc.moveDown(1);

  const widths = [40, 200, 70, 70, 90];
  let y = tableHeaders(doc, ['Sr', 'Description', 'Qty', 'Unit', 'Rate (Rs)'], widths, doc.y);
  dc.lines.forEach((li, i) => {
    y = tableRow(
      doc,
      [`${i + 1}`, li.itemName, `${num(li.quantity)}`, li.unit, num(li.rate).toLocaleString('en-IN')],
      widths,
      y,
      i % 2 === 1,
    );
  });
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(8).fillColor(MUTED).text('This is a computer-generated delivery challan.', MARGIN, doc.y, { align: 'center', width: CONTENT_W });
  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: `delivery-challan-${dc.dcNumber}.pdf` };
}

export async function reportGoodsReceipt(companyId: string, grnId: string): Promise<PdfResult> {
  const grn = await prisma.goodsReceiptNote.findFirstOrThrow({
    where: { id: grnId, companyId },
    include: { lines: { include: { resource: { select: { name: true, hsnSacCode: true } } } }, purchaseOrder: { select: { poNumber: true, vendorName: true } } },
  });
  const company = await loadCompanyForPdf(companyId);

  if (company.subscriptionPlan === 'INVENTORY') {
    const invCompany = inventoryCompanyFromPdf(company);
    const doc = newDoc();
    let y = drawInventoryDocHeader(doc, 'GOODS RECEIPT NOTE', invCompany);
    y = drawMetaGrid(
      doc,
      y,
      [
        { label: 'GRN No', value: grn.grnNumber },
        { label: 'Received', value: grn.receivedDate.toISOString().slice(0, 10) },
      ],
      [
        { label: 'PO No', value: grn.purchaseOrder.poNumber },
        { label: 'Vendor', value: grn.purchaseOrder.vendorName },
      ],
    );
    y = drawBillShipTo(doc, y, { name: grn.purchaseOrder.vendorName }, null);
    const cols = [
      { title: 'SR No', width: 36, align: 'center' as const },
      { title: 'Item & Description', width: 223 },
      { title: 'HSN/SAC', width: 70, align: 'center' as const },
      { title: 'Qty', width: 70, align: 'right' as const },
      { title: 'Unit Cost', width: 116, align: 'right' as const },
    ];
    const rows = grn.lines.map((li, i) => [
      `${i + 1}`,
      li.batchCode ? `${li.resource.name} (${li.batchCode})` : li.resource.name,
      li.resource.hsnSacCode ?? '',
      `${invMoney(num(li.quantity))} ${li.unit}`,
      invMoney(num(li.unitCost)),
    ]);
    y = drawGridTable(doc, y, cols, rows);
    y = drawPayToAndSignature(doc, y + 4, invCompany);
    drawDeclarationFooter(doc, y, invCompany);
    return { buffer: await endBuffer(doc), filename: `grn-${grn.grnNumber}.pdf` };
  }

  const doc = newDoc();
  drawBrandedHeader(doc, 'GOODS RECEIPT NOTE', company);
  doc.fontSize(11).font('Helvetica-Bold').fillColor(NAVY).text(`GRN #: ${grn.grnNumber}`, MARGIN);
  const meta = `Received: ${grn.receivedDate.toISOString().slice(0, 10)} | PO: ${grn.purchaseOrder.poNumber} | Vendor: ${grn.purchaseOrder.vendorName}`;
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(meta);
  doc.moveDown(1);

  const widths = [40, 200, 90, 70, 90];
  let y = tableHeaders(doc, ['Sr', 'Item', 'HSN', 'Qty', 'Unit Cost (Rs)'], widths, doc.y);
  grn.lines.forEach((li, i) => {
    y = tableRow(
      doc,
      [
        `${i + 1}`,
        li.resource.name,
        li.resource.hsnSacCode ?? '',
        `${num(li.quantity)} ${li.unit}${li.batchCode ? ` (${li.batchCode})` : ''}`,
        num(li.unitCost).toLocaleString('en-IN'),
      ],
      widths,
      y,
      i % 2 === 1,
    );
  });
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(8).fillColor(MUTED).text('This is a computer-generated goods receipt note.', MARGIN, doc.y, { align: 'center', width: CONTENT_W });
  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: `grn-${grn.grnNumber}.pdf` };
}

// ===========================================================================
// 3c. VENDOR BILL PDF (AP)
// ===========================================================================
export async function reportBill(companyId: string, billId: string): Promise<PdfResult> {
  const bill = await prisma.bill.findFirstOrThrow({
    where: { id: billId, companyId },
    include: {
      project: { select: { name: true, code: true } },
      vendor: { select: { name: true, gstin: true, billingAddress: true, phone: true } },
      purchaseOrder: { select: { poNumber: true } },
      goodsReceipt: { select: { grnNumber: true } },
    },
  });
  const company = await loadCompanyForPdf(companyId);

  if (company.subscriptionPlan === 'INVENTORY') {
    const invCompany = inventoryCompanyFromPdf(company);
    const doc = newDoc();
    let y = drawInventoryDocHeader(doc, 'VENDOR BILL', invCompany);
    y = drawMetaGrid(
      doc,
      y,
      [
        { label: 'Bill No', value: bill.billNumber },
        { label: 'Bill Date', value: bill.billDate.toISOString().slice(0, 10) },
        {
          label: 'Due Date',
          value: bill.dueDate ? bill.dueDate.toISOString().slice(0, 10) : null,
        },
      ],
      [
        { label: 'Status', value: bill.status },
        { label: 'PO No', value: bill.purchaseOrder?.poNumber },
        { label: 'GRN No', value: bill.goodsReceipt?.grnNumber },
        { label: 'Category', value: bill.category },
      ],
    );
    y = drawBillShipTo(
      doc,
      y,
      {
        name: bill.vendorName,
        address: bill.vendor?.billingAddress,
        gstin: bill.vendorGstin ?? bill.vendor?.gstin,
        phone: bill.vendor?.phone,
      },
      null,
    );
    const snapshotLines = extractBillSnapshotLines(bill.billSnapshot);
    if (snapshotLines.length > 0) {
      const cols = [
        { title: 'SR No', width: 28, align: 'center' as const },
        { title: 'Item & Description', width: 195 },
        { title: 'HSN/SAC', width: 52, align: 'center' as const },
        { title: 'Qty', width: 44, align: 'right' as const },
        { title: 'Units', width: 40, align: 'center' as const },
        { title: 'Rate', width: 56, align: 'right' as const },
        { title: 'GST %', width: 40, align: 'right' as const },
        { title: 'Amount', width: 60, align: 'right' as const },
      ];
      const rows = snapshotLines.map((li, i) => [
        `${i + 1}`,
        li.description,
        li.hsnSacCode ?? '',
        invMoney(li.quantity),
        li.unit,
        invMoney(li.rate),
        li.gstRate ? String(li.gstRate) : '',
        invMoney(li.amount),
      ]);
      y = drawGridTable(doc, y, cols, rows, { startX: MARGIN, wrapColIndex: 1, minRowH: 26 });
    }
    const totalLines: Array<{ label: string; value: string; bold?: boolean }> = [
      { label: 'Sub Total', value: `₹ ${invMoney(num(bill.subtotal))}` },
    ];
    if (num(bill.gstAmount) > 0) totalLines.push({ label: 'GST', value: `₹ ${invMoney(num(bill.gstAmount))}` });
    if (num(bill.retentionAmount) > 0) {
      totalLines.push({ label: 'Retention (-)', value: `- ₹ ${invMoney(num(bill.retentionAmount))}` });
    }
    if (num(bill.advanceRecoveryAmount) > 0) {
      totalLines.push({
        label: 'Advance (-)',
        value: `- ₹ ${invMoney(num(bill.advanceRecoveryAmount))}`,
      });
    }
    if (num(bill.tdsAmount) > 0) totalLines.push({ label: 'TDS (-)', value: `- ₹ ${invMoney(num(bill.tdsAmount))}` });
    totalLines.push({ label: 'Net Payable', value: `₹ ${invMoney(num(bill.total))}`, bold: true });
    if (num(bill.paidAmount) > 0) {
      totalLines.push({ label: 'Paid', value: `₹ ${invMoney(num(bill.paidAmount))}` });
      totalLines.push({
        label: 'Balance Due',
        value: `₹ ${invMoney(Math.max(0, num(bill.total) - num(bill.paidAmount)))}`,
        bold: true,
      });
    }
    y = drawTotalsAndWords(doc, y, { amountWords: amountInWordsINR(num(bill.total)), lines: totalLines });
    y = drawPayToAndSignature(doc, y, invCompany);
    drawDeclarationFooter(doc, y, invCompany);
    return { buffer: await endBuffer(doc), filename: `bill-${bill.billNumber}.pdf` };
  }

  const doc = newDoc();
  drawBrandedHeader(doc, 'VENDOR BILL', company);
  doc.fontSize(11).font('Helvetica-Bold').fillColor(NAVY).text(`Bill #: ${bill.billNumber}`, MARGIN);
  const projectLabel = bill.project.code === 'STORE' ? company?.name ?? 'Store' : bill.project.name;
  const due = bill.dueDate ? bill.dueDate.toISOString().slice(0, 10) : '—';
  let meta = `Date: ${bill.billDate.toISOString().slice(0, 10)} | Due: ${due} | ${projectLabel} | Status: ${bill.status}`;
  if (bill.purchaseOrder?.poNumber) meta += ` | PO: ${bill.purchaseOrder.poNumber}`;
  if (bill.goodsReceipt?.grnNumber) meta += ` | GRN: ${bill.goodsReceipt.grnNumber}`;
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(meta);
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fillColor('#0F172A').text('Vendor:', MARGIN);
  doc.font('Helvetica').text(bill.vendorName, MARGIN);
  const vendorGstin = bill.vendorGstin ?? bill.vendor?.gstin;
  if (vendorGstin) doc.text(`GSTIN: ${vendorGstin}`);
  if (bill.vendor?.billingAddress) doc.text(bill.vendor.billingAddress);
  if (bill.vendor?.phone) doc.text(`Phone: ${bill.vendor.phone}`);
  doc.moveDown(1);

  summaryLine(doc, 'Category', bill.category);
  summaryLine(doc, 'Subtotal', inr(num(bill.subtotal)));
  if (num(bill.gstAmount) > 0) summaryLine(doc, 'GST', inr(num(bill.gstAmount)));
  if (num(bill.retentionAmount) > 0) summaryLine(doc, 'Retention (-)', `- ${inr(num(bill.retentionAmount))}`);
  if (num(bill.advanceRecoveryAmount) > 0) {
    summaryLine(doc, 'Advance recovery (-)', `- ${inr(num(bill.advanceRecoveryAmount))}`);
  }
  if (num(bill.tdsAmount) > 0) summaryLine(doc, 'TDS (-)', `- ${inr(num(bill.tdsAmount))}`);
  doc.strokeColor(NAVY).lineWidth(1.5).moveTo(MARGIN, doc.y).lineTo(PAGE_W - MARGIN, doc.y).stroke();
  summaryLine(doc, 'NET PAYABLE', inr(num(bill.total)), true);
  if (num(bill.paidAmount) > 0) {
    summaryLine(doc, 'Paid', inr(num(bill.paidAmount)));
    summaryLine(doc, 'Balance due', inr(Math.max(0, num(bill.total) - num(bill.paidAmount))), true);
  }
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(8).fillColor(MUTED).text('This is a computer-generated vendor bill.', MARGIN, doc.y, {
    align: 'center',
    width: CONTENT_W,
  });

  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: `bill-${bill.billNumber}.pdf` };
}


// ===========================================================================
// 4. COST ESTIMATE PDF (summary)
// ===========================================================================
export async function reportEstimate(_companyId: string, _estimateId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 5. ESTIMATE COMPARISON REPORT
// ===========================================================================
export async function reportEstimateComparison(_companyId: string, _estimateIdA: string, _estimateIdB: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 6. ESTIMATE VS ACTUAL REPORT
// ===========================================================================
export async function reportEstimateVsActual(_companyId: string, _projectId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 7. PROJECT P&L STATEMENT
// ===========================================================================
export async function reportProfitLoss(_companyId: string, _projectId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 8. GST SUMMARY (GSTR-1 ready)
// ===========================================================================
export async function reportGstSummary(_companyId: string, _from?: string, _to?: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 9. TDS REPORT (Form 16A)
// ===========================================================================
export async function reportTds(_companyId: string, _from?: string, _to?: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 10. RESOURCE UTILIZATION REPORT
// ===========================================================================
export async function reportResourceUtilization(_companyId: string, _projectId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 11. BOQ vs ACTUAL COMPARISON
// ===========================================================================
export async function reportBoqVsActual(_companyId: string, _projectId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 12. MATERIAL PRICE HISTORY REPORT
// ===========================================================================
export async function reportMaterialPriceHistory(companyId: string): Promise<PdfResult> {
  const [company, resources] = await Promise.all([
    loadCompanyForPdf(companyId),
    prisma.resource.findMany({
      where: { companyId, type: 'MATERIAL', isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, unit: true, rate: true, lastRateUpdatedAt: true },
    }),
  ]);

  const histories = await Promise.all(
    resources.map((r) =>
      prisma.materialPriceHistory.findMany({
        where: { resourceId: r.id, companyId },
        orderBy: { effectiveDate: 'desc' },
        take: 5,
        select: { rate: true, effectiveDate: true, notes: true },
      }),
    ),
  );

  const doc = newDoc();
  drawBrandedHeader(doc, 'Material Price History Report', company);
  doc.moveDown(1);

  resources.forEach((r, idx) => {
    doc.y = ensureSpace(doc, 80);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text(`${r.name} (${r.unit ?? ''})`, MARGIN, doc.y);
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(`Current: Rs ${num(r.rate)}/${r.unit ?? ''} | Last updated: ${r.lastRateUpdatedAt?.toISOString().slice(0, 10) ?? 'N/A'}`);
    const history = histories[idx] ?? [];
    if (history.length > 0) {
      const widths = [120, 100, 200];
      let y = tableHeaders(doc, ['Date', 'Rate (Rs)', 'Notes'], widths, doc.y + 2);
      history.forEach((h, i) => {
        y = tableRow(doc, [h.effectiveDate.toISOString().slice(0, 10), num(h.rate).toLocaleString('en-IN'), h.notes ?? ''], widths, y, i % 2 === 1);
      });
    }
    doc.moveDown(1);
  });

  drawBrandedFooter(doc, company);
  return { buffer: await endBuffer(doc), filename: 'material-price-history.pdf' };
}

// ===========================================================================
// 15. PROJECT MATERIAL RATE SHEET
// ===========================================================================

export async function reportProjectMaterialRates(_companyId: string, _projectId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 13. MEASUREMENT BOOK (RA certified quantities per BOQ line)
// ===========================================================================
export async function reportMeasurementBook(_companyId: string, _projectId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 14. ABSTRACT SHEET (section-wise BOQ abstract)
// ===========================================================================
export async function reportAbstractSheet(_companyId: string, _projectId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 16. SUBCONTRACT WO MEASUREMENT BOOK
// ===========================================================================
export async function reportSubcontractMeasurementBook(_companyId: string, _projectId: string, _workOrderId: string): Promise<PdfResult> {
  return erpUnavailable();
}

// ===========================================================================
// 17. SUBCONTRACT WO ABSTRACT SHEET
// ===========================================================================
export async function reportSubcontractAbstractSheet(_companyId: string, _projectId: string, _workOrderId: string): Promise<PdfResult> {
  return erpUnavailable();
}
