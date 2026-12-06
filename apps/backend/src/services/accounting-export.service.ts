/**
 * BuildFlow - Accounting export service (Phase 5 §8.7).
 *
 * Provides multi-format accounting exports beyond Tally XML:
 *  1. CSV general ledger (journal entries)
 *  2. CSV sales register (invoices)
 *  3. CSV purchase register (bills)
 *  4. Excel workbook with multiple sheets (via exceljs)
 *  5. QuickBooks-compatible journal entry CSV
 */
import { Prisma, type InvoiceStatus, type BillStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';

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

type BillSnapshotLine = {
  description?: string;
  quantity?: number;
  unit?: string;
  rate?: number;
  amount?: number;
  gstRate?: number;
};

function billSnapshotLines(snapshot: unknown): BillSnapshotLine[] {
  if (!snapshot || typeof snapshot !== 'object') return [];
  const lines = (snapshot as { lines?: unknown }).lines;
  if (!Array.isArray(lines)) return [];
  return lines.filter((l): l is BillSnapshotLine => !!l && typeof l === 'object');
}

/** Outstanding customer invoices (unpaid + partially paid) as Excel with Total pending. */
export async function exportOutstandingReceivableXlsx(
  companyId: string,
  opts: { status?: string; q?: string } = {},
): Promise<Buffer> {
  const where: Prisma.InvoiceWhereInput = { companyId };
  if (opts.status && opts.status !== 'ALL') {
    where.status = opts.status as InvoiceStatus;
  } else {
    where.status = { not: 'DRAFT' };
  }

  const invoices = await prisma.invoice.findMany({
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
          gstRate: true,
        },
      },
    },
  });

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

  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BuildFlow';

  const summary = wb.addWorksheet('Summary');
  summary.addRow(['Outstanding receivables (customers)']);
  summary.addRow(['Generated at', new Date().toISOString()]);
  summary.addRow(['Documents', rows.length]);
  summary.addRow(['Total invoiced', totalInvoiced]);
  summary.addRow(['Total paid', totalPaid]);
  summary.addRow(['Total pending', totalPending]);
  summary.getRow(1).font = { bold: true };
  summary.getRow(6).font = { bold: true };

  const docs = wb.addWorksheet('Documents');
  docs.addRow([
    'Invoice No',
    'Date',
    'Due',
    'Client',
    'Phone',
    'Status',
    'Tax mode',
    'Subtotal',
    'GST',
    'Total',
    'Paid',
    'Balance',
  ]);
  docs.getRow(1).font = { bold: true };
  for (const { i, total, paid, balance } of rows) {
    docs.addRow([
      i.invoiceNumber,
      i.invoiceDate.toISOString().slice(0, 10),
      i.dueDate.toISOString().slice(0, 10),
      i.clientName,
      i.clientPhone ?? '',
      i.status,
      (i as { taxMode?: string }).taxMode ?? 'GST',
      Number(i.subtotal),
      Number(i.gstAmount),
      total,
      paid,
      balance,
    ]);
  }
  docs.addRow([]);
  const totalRow = docs.addRow(['', '', '', '', '', '', '', '', '', '', 'Total pending', totalPending]);
  totalRow.font = { bold: true };

  const lines = wb.addWorksheet('Lines');
  lines.addRow([
    'Invoice No',
    'Client',
    'Item',
    'Qty',
    'Unit',
    'Rate',
    'GST %',
    'Line amount',
    'Doc balance',
  ]);
  lines.getRow(1).font = { bold: true };
  for (const { i, balance } of rows) {
    for (const li of i.lineItems) {
      lines.addRow([
        i.invoiceNumber,
        i.clientName,
        li.description,
        Number(li.quantity),
        li.unit,
        Number(li.rate),
        Number(li.gstRate),
        Number(li.amount),
        balance,
      ]);
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

/** Outstanding vendor bills (unpaid + partially paid) as Excel with Total pending. */
export async function exportOutstandingPayableXlsx(
  companyId: string,
  opts: { status?: string; q?: string } = {},
): Promise<Buffer> {
  const where: Prisma.BillWhereInput = { companyId };
  if (opts.status && opts.status !== 'ALL') {
    where.status = opts.status as BillStatus;
  } else {
    where.status = { notIn: ['DRAFT', 'REJECTED'] };
  }

  const bills = await prisma.bill.findMany({
    where,
    orderBy: [{ billDate: 'asc' }, { billNumber: 'asc' }],
  });

  const rows = bills
    .map((b) => {
      const total = Number(b.total);
      const paid = Number(b.paidAmount);
      const balance = round2(total - paid);
      return { b, total, paid, balance, lines: billSnapshotLines(b.billSnapshot) };
    })
    .filter(({ b, balance }) => {
      if (balance <= OUTSTANDING_EPS) return false;
      return matchesQuery([b.billNumber, b.vendorName, b.vendorGstin, b.category], opts.q ?? '');
    });

  const totalPending = round2(rows.reduce((s, r) => s + r.balance, 0));
  const totalBilled = round2(rows.reduce((s, r) => s + r.total, 0));
  const totalPaid = round2(rows.reduce((s, r) => s + r.paid, 0));

  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BuildFlow';

  const summary = wb.addWorksheet('Summary');
  summary.addRow(['Outstanding payables (vendors)']);
  summary.addRow(['Generated at', new Date().toISOString()]);
  summary.addRow(['Documents', rows.length]);
  summary.addRow(['Total billed', totalBilled]);
  summary.addRow(['Total paid', totalPaid]);
  summary.addRow(['Total pending', totalPending]);
  summary.getRow(1).font = { bold: true };
  summary.getRow(6).font = { bold: true };

  const docs = wb.addWorksheet('Documents');
  docs.addRow([
    'Bill No',
    'Date',
    'Due',
    'Vendor',
    'Status',
    'Category',
    'Subtotal',
    'GST',
    'Total',
    'Paid',
    'Balance',
  ]);
  docs.getRow(1).font = { bold: true };
  for (const { b, total, paid, balance } of rows) {
    docs.addRow([
      b.billNumber,
      b.billDate.toISOString().slice(0, 10),
      b.dueDate ? b.dueDate.toISOString().slice(0, 10) : '',
      b.vendorName,
      b.status,
      b.category,
      Number(b.subtotal),
      Number(b.gstAmount),
      total,
      paid,
      balance,
    ]);
  }
  docs.addRow([]);
  const totalRow = docs.addRow(['', '', '', '', '', '', '', '', '', 'Total pending', totalPending]);
  totalRow.font = { bold: true };

  const lines = wb.addWorksheet('Lines');
  lines.addRow([
    'Bill No',
    'Vendor',
    'Item',
    'Qty',
    'Unit',
    'Rate',
    'GST %',
    'Line amount',
    'Doc balance',
  ]);
  lines.getRow(1).font = { bold: true };
  for (const { b, balance, lines: snapLines } of rows) {
    for (const li of snapLines) {
      lines.addRow([
        b.billNumber,
        b.vendorName,
        li.description ?? '',
        li.quantity ?? '',
        li.unit ?? '',
        li.rate ?? '',
        li.gstRate ?? '',
        li.amount ?? '',
        balance,
      ]);
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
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
