/**
 * Party AP/AR ledger Excel export — detailed statement with PO/GRN links and
 * one row per payment (from cash book), not only cumulative paidAmount.
 */
import { prisma } from '../lib/prisma';
import { partyMatchNames } from './party.service';
import { getCustomerLedger, getVendorLedger } from './finance.service';

function toNum(d: { toString(): string } | null | undefined): number {
  return d ? Number(d) : 0;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

type StmtRow = {
  sortDate: string;
  sortOrder: number;
  date: string;
  transaction: string;
  documentNo: string;
  poNumber: string;
  grnNumber: string;
  soNumber: string;
  documentDate: string;
  docStatus: string;
  docAmount: number | '';
  paymentAmount: number | '';
  paymentMode: string;
  runningBalance: number;
  notes: string;
};

async function loadVendorContext(companyId: string, vendorId: string) {
  const vendor = await prisma.vendor.findFirst({
    where: { id: vendorId, companyId },
    select: { id: true, name: true, businessName: true, gstin: true, phone: true, billingAddress: true },
  });
  if (!vendor) {
    const err = new Error('Vendor not found') as Error & { status?: number };
    err.status = 404;
    throw err;
  }

  const nameLabels = partyMatchNames(vendor);
  const vendorBillStatuses = ['DRAFT', 'PENDING', 'APPROVED', 'PAID'] as const;

  const bills = await prisma.bill.findMany({
    where: {
      companyId,
      status: { in: [...vendorBillStatuses] },
      OR: [
        { vendorId: vendor.id },
        ...nameLabels.map((label) => ({
          vendorName: { equals: label, mode: 'insensitive' as const },
        })),
      ],
    },
    orderBy: { billDate: 'asc' },
    include: {
      purchaseOrder: { select: { poNumber: true } },
      goodsReceipt: { select: { grnNumber: true } },
    },
  });

  const debitNotes = await prisma.debitNote.findMany({
    where: {
      companyId,
      status: 'ISSUED',
      OR: [
        { vendorId: vendor.id },
        ...nameLabels.map((label) => ({
          vendorName: { equals: label, mode: 'insensitive' as const },
        })),
      ],
    },
    orderBy: { debitDate: 'asc' },
  });

  const billIds = bills.map((b) => b.id);
  const payments = await prisma.inventoryCashBookEntry.findMany({
    where: {
      companyId,
      entryType: 'VENDOR_PAYMENT',
      OR: [{ billId: { in: billIds } }, { vendorId: vendor.id }],
    },
    orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }],
  });

  const paymentsByBill = new Map<string, typeof payments>();
  for (const p of payments) {
    if (!p.billId) continue;
    const list = paymentsByBill.get(p.billId) ?? [];
    list.push(p);
    paymentsByBill.set(p.billId, list);
  }

  return { vendor, bills, debitNotes, paymentsByBill };
}

async function loadCustomerContext(companyId: string, customerId: string) {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, companyId },
    select: { id: true, name: true, businessName: true, gstin: true, phone: true, billingAddress: true },
  });
  if (!customer) {
    const err = new Error('Customer not found') as Error & { status?: number };
    err.status = 404;
    throw err;
  }

  const nameLabels = partyMatchNames(customer);
  const invoiceStatuses = ['SENT', 'PAID', 'OVERDUE'] as const;

  const invoices = await prisma.invoice.findMany({
    where: {
      companyId,
      status: { in: [...invoiceStatuses] },
      OR: [
        { customerId: customer.id },
        ...nameLabels.map((label) => ({
          clientName: { equals: label, mode: 'insensitive' as const },
        })),
      ],
    },
    orderBy: { invoiceDate: 'asc' },
    include: {
      salesOrder: { select: { soNumber: true } },
    },
  });

  const creditNotes = await prisma.creditNote.findMany({
    where: {
      companyId,
      status: 'ISSUED',
      OR: [
        { customerId: customer.id },
        ...nameLabels.map((label) => ({
          customerName: { equals: label, mode: 'insensitive' as const },
        })),
      ],
    },
    orderBy: { creditDate: 'asc' },
  });

  const invoiceIds = invoices.map((i) => i.id);
  const payments = await prisma.inventoryCashBookEntry.findMany({
    where: {
      companyId,
      entryType: 'SALE_COLLECTION',
      OR: [{ invoiceId: { in: invoiceIds } }, { customerId: customer.id }],
    },
    orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }],
  });

  const paymentsByInvoice = new Map<string, typeof payments>();
  for (const p of payments) {
    if (!p.invoiceId) continue;
    const list = paymentsByInvoice.get(p.invoiceId) ?? [];
    list.push(p);
    paymentsByInvoice.set(p.invoiceId, list);
  }

  return { customer, invoices, creditNotes, paymentsByInvoice };
}

function buildVendorStatementRows(
  bills: Awaited<ReturnType<typeof loadVendorContext>>['bills'],
  debitNotes: Awaited<ReturnType<typeof loadVendorContext>>['debitNotes'],
  paymentsByBill: Awaited<ReturnType<typeof loadVendorContext>>['paymentsByBill'],
): StmtRow[] {
  const rows: StmtRow[] = [];

  for (const b of bills) {
    const po = b.purchaseOrder?.poNumber ?? '';
    const grn = b.goodsReceipt?.grnNumber ?? '';
    const billDate = isoDate(b.billDate);
    const total = toNum(b.total);
    rows.push({
      sortDate: billDate,
      sortOrder: 0,
      date: billDate,
      transaction: 'Vendor bill',
      documentNo: b.billNumber,
      poNumber: po,
      grnNumber: grn,
      soNumber: '',
      documentDate: billDate,
      docStatus: b.status,
      docAmount: total,
      paymentAmount: '',
      paymentMode: '',
      runningBalance: 0,
      notes: b.category,
    });

    const pays = paymentsByBill.get(b.id) ?? [];
    let payIdx = 0;
    for (const p of pays) {
      payIdx += 1;
      rows.push({
        sortDate: isoDate(p.entryDate),
        sortOrder: payIdx,
        date: isoDate(p.entryDate),
        transaction: 'Payment to vendor',
        documentNo: b.billNumber,
        poNumber: po,
        grnNumber: grn,
        soNumber: '',
        documentDate: billDate,
        docStatus: '',
        docAmount: '',
        paymentAmount: toNum(p.amount),
        paymentMode: p.paymentMode,
        runningBalance: 0,
        notes: p.reference ?? p.description,
      });
    }

    const paid = toNum(b.paidAmount);
    if (paid > 0.01 && pays.length === 0) {
      rows.push({
        sortDate: b.paidAt ? isoDate(b.paidAt) : billDate,
        sortOrder: 1,
        date: b.paidAt ? isoDate(b.paidAt) : billDate,
        transaction: 'Payment to vendor',
        documentNo: b.billNumber,
        poNumber: po,
        grnNumber: grn,
        soNumber: '',
        documentDate: billDate,
        docStatus: '',
        docAmount: '',
        paymentAmount: paid,
        paymentMode: '',
        runningBalance: 0,
        notes: 'Recorded on bill (no separate payment lines in cash book)',
      });
    }
  }

  for (const dn of debitNotes) {
    const d = isoDate(dn.debitDate);
    rows.push({
      sortDate: d,
      sortOrder: 0,
      date: d,
      transaction: 'Debit note',
      documentNo: dn.debitNoteNumber,
      poNumber: '',
      grnNumber: '',
      soNumber: '',
      documentDate: d,
      docStatus: 'ISSUED',
      docAmount: -toNum(dn.total),
      paymentAmount: '',
      paymentMode: '',
      runningBalance: 0,
      notes: dn.notes ?? '',
    });
  }

  rows.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || a.sortOrder - b.sortOrder);
  let running = 0;
  for (const r of rows) {
    const delta =
      typeof r.docAmount === 'number'
        ? r.docAmount
        : typeof r.paymentAmount === 'number'
          ? -r.paymentAmount
          : 0;
    running = Math.round((running + delta) * 100) / 100;
    r.runningBalance = running;
  }
  return rows;
}

function buildCustomerStatementRows(
  invoices: Awaited<ReturnType<typeof loadCustomerContext>>['invoices'],
  creditNotes: Awaited<ReturnType<typeof loadCustomerContext>>['creditNotes'],
  paymentsByInvoice: Awaited<ReturnType<typeof loadCustomerContext>>['paymentsByInvoice'],
): StmtRow[] {
  const rows: StmtRow[] = [];

  for (const inv of invoices) {
    const so = inv.salesOrder?.soNumber ?? '';
    const invDate = isoDate(inv.invoiceDate);
    const total = toNum(inv.total);
    rows.push({
      sortDate: invDate,
      sortOrder: 0,
      date: invDate,
      transaction: 'Sales invoice',
      documentNo: inv.invoiceNumber,
      poNumber: '',
      grnNumber: '',
      soNumber: so,
      documentDate: invDate,
      docStatus: inv.status,
      docAmount: total,
      paymentAmount: '',
      paymentMode: '',
      runningBalance: 0,
      notes: inv.taxMode,
    });

    const pays = paymentsByInvoice.get(inv.id) ?? [];
    let payIdx = 0;
    for (const p of pays) {
      payIdx += 1;
      rows.push({
        sortDate: isoDate(p.entryDate),
        sortOrder: payIdx,
        date: isoDate(p.entryDate),
        transaction: 'Payment received',
        documentNo: inv.invoiceNumber,
        poNumber: '',
        grnNumber: '',
        soNumber: so,
        documentDate: invDate,
        docStatus: '',
        docAmount: '',
        paymentAmount: toNum(p.amount),
        paymentMode: p.paymentMode,
        runningBalance: 0,
        notes: p.reference ?? p.description,
      });
    }

    const paid = toNum(inv.paidAmount);
    if (paid > 0.01 && pays.length === 0) {
      rows.push({
        sortDate: invDate,
        sortOrder: 1,
        date: invDate,
        transaction: 'Payment received',
        documentNo: inv.invoiceNumber,
        poNumber: '',
        grnNumber: '',
        soNumber: so,
        documentDate: invDate,
        docStatus: '',
        docAmount: '',
        paymentAmount: paid,
        paymentMode: '',
        runningBalance: 0,
        notes: 'Recorded on invoice (no separate payment lines in cash book)',
      });
    }
  }

  for (const cn of creditNotes) {
    const d = isoDate(cn.creditDate);
    rows.push({
      sortDate: d,
      sortOrder: 0,
      date: d,
      transaction: 'Credit note',
      documentNo: cn.creditNoteNumber,
      poNumber: '',
      grnNumber: '',
      soNumber: '',
      documentDate: d,
      docStatus: 'ISSUED',
      docAmount: -toNum(cn.total),
      paymentAmount: '',
      paymentMode: '',
      runningBalance: 0,
      notes: cn.notes ?? '',
    });
  }

  rows.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || a.sortOrder - b.sortOrder);
  let running = 0;
  for (const r of rows) {
    const delta =
      typeof r.docAmount === 'number'
        ? r.docAmount
        : typeof r.paymentAmount === 'number'
          ? -r.paymentAmount
          : 0;
    running = Math.round((running + delta) * 100) / 100;
    r.runningBalance = running;
  }
  return rows;
}

function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/-+/g, '-').slice(0, 48);
}

async function writeWorkbook(opts: {
  title: string;
  partyLabel: string;
  party: { name: string; businessName?: string | null; gstin?: string | null; phone?: string | null; billingAddress?: string | null };
  ledgerType: 'AP' | 'AR';
  outstanding: number;
  statementRows: StmtRow[];
  documentsSheet: { name: string; headers: string[]; rows: (string | number)[][] };
}): Promise<{ buffer: Buffer; filename: string }> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BuildFlow';
  const generated = isoDate(new Date());

  const summary = wb.addWorksheet('Summary');
  summary.addRow(['Account statement', opts.title]);
  summary.addRow(['Type', opts.ledgerType === 'AP' ? 'Vendor payables (AP)' : 'Customer receivables (AR)']);
  summary.addRow(['Party', opts.party.name]);
  if (opts.party.businessName) summary.addRow(['Business name', opts.party.businessName]);
  if (opts.party.gstin) summary.addRow(['GSTIN', opts.party.gstin]);
  if (opts.party.phone) summary.addRow(['Phone', opts.party.phone]);
  if (opts.party.billingAddress) summary.addRow(['Address', opts.party.billingAddress]);
  summary.addRow(['Generated on', generated]);
  summary.addRow(['Balance due', opts.outstanding]);
  summary.getRow(1).font = { bold: true, size: 14 };

  const stmt = wb.addWorksheet('Statement');
  const headers = [
    'Date',
    'Transaction',
    'Document no.',
    'PO no.',
    'GRN no.',
    'Sales order no.',
    'Document date',
    'Document status',
    'Bill / invoice amount (₹)',
    'Payment amount (₹)',
    'Payment mode',
    'Running balance (₹)',
    'Notes',
  ];
  stmt.addRow(headers);
  stmt.getRow(1).font = { bold: true };
  for (const r of opts.statementRows) {
    stmt.addRow([
      r.date,
      r.transaction,
      r.documentNo,
      r.poNumber,
      r.grnNumber,
      r.soNumber,
      r.documentDate,
      r.docStatus,
      r.docAmount === '' ? '' : r.docAmount,
      r.paymentAmount === '' ? '' : r.paymentAmount,
      r.paymentMode,
      r.runningBalance,
      r.notes,
    ]);
  }
  stmt.columns.forEach((col) => {
    col.width = 16;
  });

  const docs = wb.addWorksheet(opts.documentsSheet.name);
  docs.addRow(opts.documentsSheet.headers);
  docs.getRow(1).font = { bold: true };
  for (const row of opts.documentsSheet.rows) {
    docs.addRow(row);
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const filename = `${opts.ledgerType === 'AP' ? 'vendor' : 'customer'}-ledger-${safeFilename(opts.party.name)}-${generated}.xlsx`;
  return { buffer, filename };
}

export async function buildVendorLedgerExcel(
  companyId: string,
  vendorId: string,
): Promise<{ buffer: Buffer; filename: string }> {
  const summary = await getVendorLedger(companyId, vendorId);
  const { vendor, bills, debitNotes, paymentsByBill } = await loadVendorContext(companyId, vendorId);
  const statementRows = buildVendorStatementRows(bills, debitNotes, paymentsByBill);

  const docRows: (string | number)[][] = bills.map((b) => {
    const pays = paymentsByBill.get(b.id) ?? [];
    const paid = toNum(b.paidAmount);
    const total = toNum(b.total);
    const lastPay = pays.length ? isoDate(pays[pays.length - 1]!.entryDate) : b.paidAt ? isoDate(b.paidAt) : '';
    return [
      b.billNumber,
      isoDate(b.billDate),
      b.status,
      b.purchaseOrder?.poNumber ?? '',
      b.goodsReceipt?.grnNumber ?? '',
      b.category,
      toNum(b.subtotal),
      toNum(b.gstAmount),
      total,
      paid,
      Math.max(0, Math.round((total - paid) * 100) / 100),
      lastPay,
      pays.length,
    ];
  });

  return writeWorkbook({
    title: summary.partyName,
    partyLabel: 'Vendor',
    party: vendor,
    ledgerType: 'AP',
    outstanding: summary.outstanding,
    statementRows,
    documentsSheet: {
      name: 'Bills & POs',
      headers: [
        'Bill no.',
        'Bill date',
        'Status',
        'PO no.',
        'GRN no.',
        'Category',
        'Subtotal (₹)',
        'GST (₹)',
        'Total (₹)',
        'Paid (₹)',
        'Balance due (₹)',
        'Last payment date',
        'Payment count',
      ],
      rows: docRows,
    },
  });
}

export async function buildCustomerLedgerExcel(
  companyId: string,
  customerId: string,
): Promise<{ buffer: Buffer; filename: string }> {
  const summary = await getCustomerLedger(companyId, customerId);
  const { customer, invoices, creditNotes, paymentsByInvoice } = await loadCustomerContext(
    companyId,
    customerId,
  );
  const statementRows = buildCustomerStatementRows(invoices, creditNotes, paymentsByInvoice);

  const docRows: (string | number)[][] = invoices.map((inv) => {
    const pays = paymentsByInvoice.get(inv.id) ?? [];
    const paid = toNum(inv.paidAmount);
    const total = toNum(inv.total);
    return [
      inv.invoiceNumber,
      isoDate(inv.invoiceDate),
      isoDate(inv.dueDate),
      inv.status,
      inv.salesOrder?.soNumber ?? '',
      total,
      paid,
      Math.max(0, Math.round((total - paid) * 100) / 100),
      pays.length,
    ];
  });

  return writeWorkbook({
    title: summary.partyName,
    partyLabel: 'Customer',
    party: customer,
    ledgerType: 'AR',
    outstanding: summary.outstanding,
    statementRows,
    documentsSheet: {
      name: 'Invoices',
      headers: [
        'Invoice no.',
        'Invoice date',
        'Due date',
        'Status',
        'Sales order no.',
        'Total (₹)',
        'Received (₹)',
        'Balance due (₹)',
        'Payment count',
      ],
      rows: docRows,
    },
  });
}