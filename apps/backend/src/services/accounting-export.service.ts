/**
 * BuildFlow - Accounting export service (Phase 5 §8.7).
 *
 * Provides multi-format accounting exports beyond Tally XML:
 *  1. CSV general ledger (journal entries)
 *  2. CSV sales register (invoices)
 *  3. CSV purchase register (bills)
 *  4. Outstanding AR/AP PDFs (unpaid + partially paid, with line items)
 *  5. QuickBooks-compatible journal entry CSV
 */
import PDFDocument from 'pdfkit';
import { Prisma, type InvoiceStatus, type BillStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { extractBillSnapshotLines } from './bill.service';
import { loadCompanyForPdf } from './pdf-report.service';
import {
  PDF_MARGIN,
  PDF_PAGE_W,
  PDF_CONTENT_W,
  PDF_NAVY,
  PDF_MUTED,
  PDF_BORDER,
  PDF_AMBER,
  formatINR,
  formatPDFDate,
  ensureSpace,
  drawTableHeader,
  drawTableRow,
  drawSummaryLine,
  drawSectionHeading,
} from './pdf-layout';

function csvEscape(s: string | number | null | undefined): string {
  let str = String(s ?? '');
  if (/^[=+\-@]/.test(str)) str = `'${str}`;
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function toCSV(headers: string[], rows: (string | number | null)[][]): string {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  return lines.join('\n');
}

export async function exportJournalEntriesCSV(companyId: string, opts: { projectId?: string; fromDate?: string; toDate?: string }): Promise<string> {
  const where: Record<string, unknown> = { companyId };
  if (opts.projectId) where.projectId = opts.projectId;
  if (opts.fromDate || opts.toDate) {
    where.entryDate = {};
    if (opts.fromDate) (where.entryDate as Record<string, unknown>).gte = new Date(opts.fromDate);
    if (opts.toDate) (where.entryDate as Record<string, unknown>).lte = new Date(opts.toDate);
  }
  const entries = await prisma.journalEntry.findMany({ where, orderBy: { entryDate: 'asc' }, include: { project: { select: { name: true } } } });
  const headers = ['Date', 'Description', 'Reference', 'Debit Account', 'Credit Account', 'Amount', 'Project'];
  const rows = entries.map((e) => [e.entryDate.toISOString().slice(0, 10), e.description ?? '', e.reference ?? '', e.debitAccount, e.creditAccount, Number(e.amount).toFixed(2), e.project?.name ?? '']);
  return toCSV(headers, rows);
}

export async function exportSalesRegisterCSV(companyId: string, opts: { projectId?: string; fromDate?: string; toDate?: string }): Promise<string> {
  const where: Record<string, unknown> = { companyId, status: { in: ['SENT', 'PAID', 'OVERDUE'] } };
  if (opts.projectId) where.projectId = opts.projectId;
  if (opts.fromDate || opts.toDate) {
    where.invoiceDate = {};
    if (opts.fromDate) (where.invoiceDate as Record<string, unknown>).gte = new Date(opts.fromDate);
    if (opts.toDate) (where.invoiceDate as Record<string, unknown>).lte = new Date(opts.toDate);
  }
  const invoices = await prisma.invoice.findMany({ where, orderBy: { invoiceDate: 'asc' }, include: { project: { select: { name: true } } } });
  const headers = ['Invoice No', 'Date', 'Client', 'Client GSTIN', 'Subtotal', 'GST', 'CGST', 'SGST', 'IGST', 'TDS', 'Total', 'Paid', 'Status', 'Type', 'Project'];
  const rows = invoices.map((i) => [i.invoiceNumber, i.invoiceDate.toISOString().slice(0, 10), i.clientName, i.clientGstin ?? '', Number(i.subtotal).toFixed(2), Number(i.gstAmount).toFixed(2), Number(i.cgstAmount).toFixed(2), Number(i.sgstAmount).toFixed(2), Number(i.igstAmount).toFixed(2), Number(i.tdsAmount).toFixed(2), Number(i.total).toFixed(2), Number(i.paidAmount).toFixed(2), i.status, i.invoiceType, i.project?.name ?? '']);
  return toCSV(headers, rows);
}

export async function exportPurchaseRegisterCSV(companyId: string, opts: { projectId?: string; fromDate?: string; toDate?: string }): Promise<string> {
  // Match Tally purchase export: only approved/paid obligations (no DRAFT/PENDING/REJECTED).
  const where: Record<string, unknown> = { companyId, status: { in: ['APPROVED', 'PAID'] } };
  if (opts.projectId) where.projectId = opts.projectId;
  if (opts.fromDate || opts.toDate) {
    where.billDate = {};
    if (opts.fromDate) (where.billDate as Record<string, unknown>).gte = new Date(opts.fromDate);
    if (opts.toDate) (where.billDate as Record<string, unknown>).lte = new Date(opts.toDate);
  }
  const bills = await prisma.bill.findMany({ where, orderBy: { billDate: 'asc' }, include: { project: { select: { name: true } } } });
  const headers = ['Bill No', 'Date', 'Vendor', 'Vendor GSTIN', 'Subtotal', 'GST', 'TDS', 'Total', 'Paid', 'Status', 'Category', 'Project'];
  const rows = bills.map((b) => [b.billNumber, b.billDate.toISOString().slice(0, 10), b.vendorName, b.vendorGstin ?? '', Number(b.subtotal).toFixed(2), Number(b.gstAmount).toFixed(2), Number(b.tdsAmount).toFixed(2), Number(b.total).toFixed(2), Number(b.paidAmount).toFixed(2), b.status, b.category, b.project?.name ?? '']);
  return toCSV(headers, rows);
}

const OUTSTANDING_EPS = 0.01;

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function matchesQuery(haystacks: Array<string | null | undefined>, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return haystacks.some((h) => (h ?? '').toLowerCase().includes(needle));
}

function endPdfBuffer(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function drawOutstandingHeader(
  doc: PDFKit.PDFDocument,
  title: string,
  companyName: string,
) {
  doc.rect(0, 0, PDF_PAGE_W, 6).fill(PDF_AMBER);
  doc
    .fillColor(PDF_NAVY)
    .fontSize(16)
    .font('Helvetica-Bold')
    .text(companyName || 'BuildFlow', PDF_MARGIN, 20, { width: PDF_CONTENT_W });
  doc
    .fillColor(PDF_NAVY)
    .fontSize(13)
    .font('Helvetica-Bold')
    .text(title, PDF_MARGIN, 44, { width: PDF_CONTENT_W });
  doc
    .strokeColor(PDF_BORDER)
    .lineWidth(1)
    .moveTo(PDF_MARGIN, 64)
    .lineTo(PDF_PAGE_W - PDF_MARGIN, 64)
    .stroke();
  doc.y = 74;
}

function drawOutstandingFooter(doc: PDFKit.PDFDocument, companyName: string) {
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    const origBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 24;
    doc
      .strokeColor(PDF_BORDER)
      .lineWidth(0.5)
      .moveTo(PDF_MARGIN, y - 5)
      .lineTo(PDF_PAGE_W - PDF_MARGIN, y - 5)
      .stroke();
    doc
      .fillColor(PDF_MUTED)
      .fontSize(7.5)
      .font('Helvetica')
      .text(companyName || 'BuildFlow', PDF_MARGIN, y, {
        width: PDF_CONTENT_W - 140,
        lineBreak: false,
      });
    doc.text(`Page ${i + 1} of ${pages.count}`, PDF_PAGE_W - PDF_MARGIN - 120, y, {
      width: 120,
      align: 'right',
      lineBreak: false,
    });
    doc.page.margins.bottom = origBottom;
  }
}

type OutstandingLine = {
  description: string;
  quantity: number | string;
  unit: string;
  rate: number | string;
  amount: number | string;
};

const ITEM_WIDTHS = [220, 55, 50, 70, 80];

function drawDocItems(
  doc: PDFKit.PDFDocument,
  lines: OutstandingLine[],
): void {
  if (lines.length === 0) {
    doc.y = ensureSpace(doc, 16);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(PDF_MUTED)
      .text('No line items on this document.', PDF_MARGIN, doc.y);
    doc.moveDown(0.4);
    return;
  }
  let y = ensureSpace(doc, 40);
  y = drawTableHeader(doc, ['Item', 'Qty', 'Unit', 'Rate', 'Amount'], ITEM_WIDTHS, y);
  lines.forEach((li, idx) => {
    const qty =
      typeof li.quantity === 'number' ? String(li.quantity) : String(li.quantity || '');
    const rate =
      typeof li.rate === 'number' ? formatINR(li.rate) : String(li.rate || '');
    const amount =
      typeof li.amount === 'number' ? formatINR(li.amount) : String(li.amount || '');
    y = drawTableRow(
      doc,
      [li.description || 'Item', qty, li.unit || '', rate, amount],
      ITEM_WIDTHS,
      y,
      idx % 2 === 1,
    );
  });
  doc.y = y + 6;
}

/** Outstanding customer invoices (unpaid + partially paid) as PDF with items. */
export async function exportOutstandingReceivablePdf(
  companyId: string,
  opts: { status?: string; q?: string } = {},
): Promise<{ buffer: Buffer; filename: string }> {
  const where: Prisma.InvoiceWhereInput = { companyId };
  if (opts.status && opts.status !== 'ALL') {
    where.status = opts.status as InvoiceStatus;
  } else {
    where.status = { not: 'DRAFT' };
  }

  const [invoices, company] = await Promise.all([
    prisma.invoice.findMany({
      where,
      orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
      include: {
        lineItems: {
          select: {
            description: true,
            quantity: true,
            unit: true,
            rate: true,
            amount: true,
          },
        },
      },
    }),
    loadCompanyForPdf(companyId),
  ]);

  const rows = invoices
    .map((i) => {
      const total = Number(i.total);
      const paid = Number(i.paidAmount);
      const balance = round2(total - paid);
      return { i, total, paid, balance };
    })
    .filter(({ i, balance }) => {
      if (balance <= OUTSTANDING_EPS) return false;
      return matchesQuery(
        [i.invoiceNumber, i.clientName, i.clientPhone, i.clientGstin],
        opts.q ?? '',
      );
    });

  const totalPending = round2(rows.reduce((s, r) => s + r.balance, 0));
  const totalInvoiced = round2(rows.reduce((s, r) => s + r.total, 0));
  const totalPaid = round2(rows.reduce((s, r) => s + r.paid, 0));

  const doc = new PDFDocument({
    size: 'A4',
    bufferPages: true,
    margins: { top: PDF_MARGIN, bottom: PDF_MARGIN, left: PDF_MARGIN, right: PDF_MARGIN },
  });
  drawOutstandingHeader(doc, 'Outstanding receivables', company.name);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(PDF_MUTED)
    .text(
      `Unpaid & partially paid · Generated ${new Date().toLocaleString('en-IN')}`,
      PDF_MARGIN,
      doc.y,
    );
  doc.moveDown(0.8);

  drawSummaryLine(doc, 'Documents', String(rows.length));
  drawSummaryLine(doc, 'Total invoiced', formatINR(totalInvoiced));
  drawSummaryLine(doc, 'Total paid', formatINR(totalPaid));
  drawSummaryLine(doc, 'Total pending', formatINR(totalPending), true);
  doc.moveDown(0.6);

  if (rows.length === 0) {
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(PDF_MUTED)
      .text('No outstanding customer invoices for this filter.', PDF_MARGIN, doc.y);
  }

  for (const { i, total, paid, balance } of rows) {
    drawSectionHeading(doc, `${i.invoiceNumber} · ${i.clientName}`);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(PDF_MUTED)
      .text(
        [
          `Date ${formatPDFDate(i.invoiceDate)}`,
          `Due ${formatPDFDate(i.dueDate)}`,
          i.status,
          (i as { taxMode?: string }).taxMode === 'NON_GST' ? 'Non-GST' : 'GST',
        ].join(' · '),
        PDF_MARGIN,
        doc.y,
        { width: PDF_CONTENT_W },
      );
    doc.moveDown(0.35);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#0F172A')
      .text(
        `Total ${formatINR(total)} · Paid ${formatINR(paid)} · Balance ${formatINR(balance)}`,
        PDF_MARGIN,
        doc.y,
        { width: PDF_CONTENT_W },
      );
    doc.moveDown(0.45);
    drawDocItems(
      doc,
      i.lineItems.map((li) => ({
        description: li.description,
        quantity: Number(li.quantity),
        unit: li.unit,
        rate: Number(li.rate),
        amount: Number(li.amount),
      })),
    );
  }

  drawOutstandingFooter(doc, company.name);
  return {
    buffer: await endPdfBuffer(doc),
    filename: 'outstanding-receivable.pdf',
  };
}

/** Outstanding vendor bills (unpaid + partially paid) as PDF with items. */
export async function exportOutstandingPayablePdf(
  companyId: string,
  opts: { status?: string; q?: string } = {},
): Promise<{ buffer: Buffer; filename: string }> {
  const where: Prisma.BillWhereInput = { companyId };
  if (opts.status && opts.status !== 'ALL') {
    where.status = opts.status as BillStatus;
  } else {
    where.status = { notIn: ['DRAFT', 'REJECTED'] };
  }

  const [bills, company] = await Promise.all([
    prisma.bill.findMany({
      where,
      orderBy: [{ billDate: 'asc' }, { billNumber: 'asc' }],
    }),
    loadCompanyForPdf(companyId),
  ]);

  const rows = bills
    .map((b) => {
      const total = Number(b.total);
      const paid = Number(b.paidAmount);
      const balance = round2(total - paid);
      return { b, total, paid, balance, lines: extractBillSnapshotLines(b.billSnapshot) };
    })
    .filter(({ b, balance }) => {
      if (balance <= OUTSTANDING_EPS) return false;
      return matchesQuery([b.billNumber, b.vendorName, b.vendorGstin, b.category], opts.q ?? '');
    });

  const totalPending = round2(rows.reduce((s, r) => s + r.balance, 0));
  const totalBilled = round2(rows.reduce((s, r) => s + r.total, 0));
  const totalPaid = round2(rows.reduce((s, r) => s + r.paid, 0));

  const doc = new PDFDocument({
    size: 'A4',
    bufferPages: true,
    margins: { top: PDF_MARGIN, bottom: PDF_MARGIN, left: PDF_MARGIN, right: PDF_MARGIN },
  });
  drawOutstandingHeader(doc, 'Outstanding payables', company.name);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(PDF_MUTED)
    .text(
      `Unpaid & partially paid · Generated ${new Date().toLocaleString('en-IN')}`,
      PDF_MARGIN,
      doc.y,
    );
  doc.moveDown(0.8);

  drawSummaryLine(doc, 'Documents', String(rows.length));
  drawSummaryLine(doc, 'Total billed', formatINR(totalBilled));
  drawSummaryLine(doc, 'Total paid', formatINR(totalPaid));
  drawSummaryLine(doc, 'Total pending', formatINR(totalPending), true);
  doc.moveDown(0.6);

  if (rows.length === 0) {
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor(PDF_MUTED)
      .text('No outstanding vendor bills for this filter.', PDF_MARGIN, doc.y);
  }

  for (const { b, total, paid, balance, lines } of rows) {
    drawSectionHeading(doc, `${b.billNumber} · ${b.vendorName}`);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(PDF_MUTED)
      .text(
        [
          `Date ${formatPDFDate(b.billDate)}`,
          b.dueDate ? `Due ${formatPDFDate(b.dueDate)}` : null,
          b.status,
          b.category,
        ]
          .filter(Boolean)
          .join(' · '),
        PDF_MARGIN,
        doc.y,
        { width: PDF_CONTENT_W },
      );
    doc.moveDown(0.35);
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor('#0F172A')
      .text(
        `Total ${formatINR(total)} · Paid ${formatINR(paid)} · Balance ${formatINR(balance)}`,
        PDF_MARGIN,
        doc.y,
        { width: PDF_CONTENT_W },
      );
    doc.moveDown(0.45);
    drawDocItems(
      doc,
      lines.map((li) => ({
        description: li.description,
        quantity: li.quantity,
        unit: li.unit,
        rate: li.rate,
        amount: li.amount,
      })),
    );
  }

  drawOutstandingFooter(doc, company.name);
  return {
    buffer: await endPdfBuffer(doc),
    filename: 'outstanding-payable.pdf',
  };
}

export async function exportQuickBooksJournalCSV(companyId: string, opts: { projectId?: string; fromDate?: string; toDate?: string }): Promise<string> {
  const where: Record<string, unknown> = { companyId };
  if (opts.projectId) where.projectId = opts.projectId;
  if (opts.fromDate || opts.toDate) {
    where.entryDate = {};
    if (opts.fromDate) (where.entryDate as Record<string, unknown>).gte = new Date(opts.fromDate);
    if (opts.toDate) (where.entryDate as Record<string, unknown>).lte = new Date(opts.toDate);
  }
  const entries = await prisma.journalEntry.findMany({ where, orderBy: { entryDate: 'asc' } });
  // QuickBooks Journal Entry import format
  const headers = ['Journal No', 'Date', 'Account', 'Debit', 'Credit', 'Description', 'Name', 'Class'];
  const rows: (string | number | null)[][] = [];
  for (const e of entries) {
    rows.push([e.id, e.entryDate.toISOString().slice(0, 10), e.debitAccount, Number(e.amount).toFixed(2), '', e.description ?? '', '', '']);
    rows.push([e.id, e.entryDate.toISOString().slice(0, 10), e.creditAccount, '', Number(e.amount).toFixed(2), e.description ?? '', '', '']);
  }
  return toCSV(headers, rows);
}
