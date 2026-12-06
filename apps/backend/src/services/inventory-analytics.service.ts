/**
 * BuildFlow - Inventory analytics service (INVENTORY_HORIZONTAL_PLATFORM Phase 6).
 *
 * 6.1 Executive dashboard: inventory value, today's sales/purchases,
 *     receivables/payables, low-stock count, dead-stock count.
 * 6.2 Stock health reports: dead/slow stock classification + per-warehouse
 *     value summary.
 * 6.3 Margin reports: revenue − WAC×qty sold per item, and last-buy vs WAC.
 *
 * Documented bases:
 *   - "today" = IST calendar day (UTC+05:30).
 *   - inventory value = balance × Resource.avgCost (WAC, company-wide).
 *   - sales revenue per item = qty sold × Resource.rate (catalog sale price).
 *   - receivables = open invoice total − paid − issued credit notes.
 *   - payables    = open bill total − paid − issued debit notes.
 *   - dead stock  = on-hand > 0 with no OUT movement in the last N days (default 90).
 */
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function round4(n: number) {
  return Math.round(n * 10000) / 10000;
}

/** IST calendar day string (YYYY-MM-DD) for "today". */
export function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** IST day boundary as Date range for DATE-column filters. */
export function istTodayRange(): { gte: Date; lt: Date } {
  const day = istToday();
  return {
    gte: new Date(`${day}T00:00:00.000Z`),
    lt: new Date(`${day}T23:59:59.999Z`),
  };
}

async function resolveDefaultProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('Analytics are not available on this plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

async function loadOnHandByResource(
  companyId: string,
  projectId: string,
  locationId?: string,
): Promise<Map<string, number>> {
  const balances = await prisma.stockBalance.findMany({
    where: { location: { companyId, projectId, ...(locationId ? { id: locationId } : {}) } },
    select: { resourceId: true, quantity: true },
  });
  const map = new Map<string, number>();
  for (const b of balances) {
    map.set(b.resourceId, (map.get(b.resourceId) ?? 0) + Number(b.quantity));
  }
  return map;
}

async function countDeadStock(
  companyId: string,
  projectId: string,
  days: number,
): Promise<number> {
  const cutoff = new Date(Date.now() - days * 86400000);
  const [outMoved, onHand] = await Promise.all([
    prisma.stockMovement.findMany({
      where: { location: { companyId, projectId }, type: 'OUT', createdAt: { gte: cutoff } },
      select: { resourceId: true },
      distinct: ['resourceId'],
    }),
    loadOnHandByResource(companyId, projectId),
  ]);
  const moved = new Set(outMoved.map((m) => m.resourceId));
  let count = 0;
  for (const [rid, qty] of onHand) {
    if (qty > 0 && !moved.has(rid)) count += 1;
  }
  return count;
}

export async function getDashboard(
  companyId: string,
  userId: string,
  role: string,
): Promise<Record<string, number>> {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const today = istTodayRange();

  const [balances, resources, invoices, bills, creditNotes, debitNotes] = await Promise.all([
    prisma.stockBalance.findMany({
      where: { location: { companyId, projectId } },
      select: { resourceId: true, quantity: true },
    }),
    prisma.resource.findMany({
      where: { companyId, isDeleted: false },
      select: { id: true, avgCost: true, reorderPoint: true },
    }),
    prisma.invoice.findMany({
      where: { companyId, projectId },
      select: { invoiceDate: true, total: true, paidAmount: true, status: true },
    }),
    prisma.bill.findMany({
      where: { companyId, projectId },
      select: { billDate: true, total: true, paidAmount: true, status: true },
    }),
    prisma.creditNote.findMany({
      where: { companyId, projectId, status: 'ISSUED' },
      select: { total: true },
    }),
    prisma.debitNote.findMany({
      where: { companyId, projectId, status: 'ISSUED' },
      select: { total: true },
    }),
  ]);

  const resourceById = new Map(resources.map((r) => [r.id, r]));
  const onHand = new Map<string, number>();

  // Inventory value = balance × WAC.
  let inventoryValue = 0;
  for (const b of balances) {
    const qty = Number(b.quantity);
    onHand.set(b.resourceId, (onHand.get(b.resourceId) ?? 0) + qty);
    inventoryValue += qty * Number(resourceById.get(b.resourceId)?.avgCost ?? 0);
  }

  const salesToday = invoices
    .filter(
      (i) =>
        i.status !== 'DRAFT' &&
        i.invoiceDate >= today.gte &&
        i.invoiceDate < today.lt,
    )
    .reduce((s, i) => s + Number(i.total), 0);
  const purchasesToday = bills
    .filter(
      (b) =>
        b.status !== 'DRAFT' &&
        b.status !== 'REJECTED' &&
        b.billDate >= today.gte &&
        b.billDate < today.lt,
    )
    .reduce((s, b) => s + Number(b.total), 0);

  const receivables =
    invoices
      .filter((i) => i.status !== 'DRAFT')
      .reduce((s, i) => s + (Number(i.total) - Number(i.paidAmount)), 0) -
    creditNotes.reduce((s, c) => s + Number(c.total), 0);
  const payables =
    bills
      .filter((b) => b.status !== 'DRAFT' && b.status !== 'REJECTED')
      .reduce((s, b) => s + (Number(b.total) - Number(b.paidAmount)), 0) -
    debitNotes.reduce((s, d) => s + Number(d.total), 0);

  const lowStockCount = resources.filter(
    (r) => Number(r.reorderPoint ?? 0) > 0 && (onHand.get(r.id) ?? 0) < Number(r.reorderPoint),
  ).length;

  return {
    inventoryValue: round2(inventoryValue),
    salesToday: round2(salesToday),
    purchasesToday: round2(purchasesToday),
    receivables: round2(Math.max(0, receivables)),
    payables: round2(Math.max(0, payables)),
    lowStockCount,
    deadStockCount: await countDeadStock(companyId, projectId, 90),
  };
}
/* ── 6.2 Stock health ─────────────────────────────────────────────── */

export interface StockHealthRow {
  resourceId: string;
  name: string;
  unit: string;
  onHand: number;
  unitCost: number;
  value: number;
  daysSinceLastOut: number | null;
  classification: 'ACTIVE' | 'SLOW' | 'DEAD';
}

const DEAD_DAYS = 90;
const SLOW_DAYS = 30;

export async function getStockHealthReport(
  companyId: string,
  userId: string,
  role: string,
  opts: { locationId?: string; days?: number } = {},
): Promise<StockHealthRow[]> {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const days = Math.min(Math.max(opts.days ?? DEAD_DAYS, 1), 365);

  const [resources, onHandMap, outMovements] = await Promise.all([
    prisma.resource.findMany({
      where: { companyId, isDeleted: false },
      select: { id: true, name: true, unit: true, avgCost: true },
    }),
    loadOnHandByResource(companyId, projectId, opts.locationId),
    prisma.stockMovement.findMany({
      where: { location: { companyId, projectId }, type: 'OUT' },
      select: { resourceId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const lastOutByResource = new Map<string, Date>();
  for (const m of outMovements) {
    if (!lastOutByResource.has(m.resourceId)) lastOutByResource.set(m.resourceId, m.createdAt);
  }

  const rows: StockHealthRow[] = [];
  for (const r of resources) {
    const onHand = onHandMap.get(r.id) ?? 0;
    if (onHand <= 0) continue;
    const lastOut = lastOutByResource.get(r.id);
    const daysSince = lastOut ? (Date.now() - lastOut.getTime()) / 86400000 : null;
    const classification: StockHealthRow['classification'] =
      lastOut === null || daysSince === null || daysSince > days
        ? 'DEAD'
        : daysSince > SLOW_DAYS
          ? 'SLOW'
          : 'ACTIVE';
    const unitCost = Number(r.avgCost ?? 0);
    rows.push({
      resourceId: r.id,
      name: r.name,
      unit: r.unit,
      onHand: round2(onHand),
      unitCost: round4(unitCost),
      value: round2(onHand * unitCost),
      daysSinceLastOut: daysSince != null ? Math.round(daysSince) : null,
      classification,
    });
  }
  return rows.sort((a, b) => b.value - a.value);
}

/* ── 6.2 Warehouse value summary ──────────────────────────────────── */

export interface WarehouseValueRow {
  locationId: string;
  name: string;
  value: number;
  itemCount: number;
}

export async function getWarehouseValueReport(
  companyId: string,
  userId: string,
  role: string,
): Promise<WarehouseValueRow[]> {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const locations = await prisma.stockLocation.findMany({
    where: { companyId, projectId, isActive: true },
    include: {
      balances: { include: { resource: { select: { avgCost: true } } } },
    },
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
  });

  return locations.map((loc) => {
    let value = 0;
    let itemCount = 0;
    for (const b of loc.balances) {
      const qty = Number(b.quantity);
      if (qty <= 0) continue;
      value += qty * Number(b.resource.avgCost ?? 0);
      itemCount += 1;
    }
    return { locationId: loc.id, name: loc.name, value: round2(value), itemCount };
  });
}

/* ── 6.3 Margin report ────────────────────────────────────────────── */

export interface MarginRow {
  resourceId: string;
  name: string;
  unit: string;
  qtySold: number;
  revenue: number;
  cogs: number;
  margin: number;
  marginPct: number;
  /** INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): 'BILLED' when invoice line links
   *  exist (billed net), else 'CATALOG' (qty sold × catalog rate). */
  revenueSource: 'BILLED' | 'CATALOG';
}

/** Sales OUT reference types (excludes internal transfers + purchase returns). */
const SALES_OUT_TYPES = ['MANUAL_ISSUE', 'DELIVERY_CHALLAN'];

export async function getMarginReport(
  companyId: string,
  userId: string,
  role: string,
): Promise<MarginRow[]> {
  const projectId = await resolveDefaultProject(companyId, userId, role);

  const [resources, movements, linkedLines] = await Promise.all([
    prisma.resource.findMany({
      where: { companyId, isDeleted: false },
      select: { id: true, name: true, unit: true, rate: true },
    }),
    // Sales OUT + SALES_RETURN IN (reverses qty/COGS for returned goods).
    prisma.stockMovement.findMany({
      where: {
        location: { companyId, projectId },
        OR: [
          { type: 'OUT', referenceType: { in: SALES_OUT_TYPES } },
          { type: 'IN', referenceType: 'SALES_RETURN' },
        ],
      },
      select: {
        resourceId: true,
        type: true,
        referenceType: true,
        quantity: true,
        unitCost: true,
        inventoryValue: true,
      },
    }),
    // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): billed net per item from
    // resource-linked invoice lines (ex-GST line amounts).
    prisma.invoiceLineItem.findMany({
      where: {
        invoice: { companyId, projectId, status: { not: 'DRAFT' } },
        resourceId: { not: null },
      },
      select: { resourceId: true, amount: true },
    }),
  ]);

  const resourceById = new Map(resources.map((r) => [r.id, r]));
  const acc = new Map<string, { qtySold: number; cogs: number }>();

  for (const m of movements) {
    const a = acc.get(m.resourceId) ?? { qtySold: 0, cogs: 0 };
    const qty = Number(m.quantity);
    const value = Number(m.inventoryValue) || Number(m.unitCost) * qty;
    if (m.type === 'IN' && m.referenceType === 'SALES_RETURN') {
      a.qtySold -= qty;
      a.cogs -= value;
    } else {
      a.qtySold += qty;
      a.cogs += value;
    }
    acc.set(m.resourceId, a);
  }

  const billedByResource = new Map<string, number>();
  for (const li of linkedLines) {
    if (!li.resourceId) continue;
    billedByResource.set(li.resourceId, (billedByResource.get(li.resourceId) ?? 0) + Number(li.amount));
  }

  const rows: MarginRow[] = [];
  for (const [resourceId, a] of acc) {
    const r = resourceById.get(resourceId);
    if (!r || a.qtySold <= 0) continue;
    const billed = billedByResource.get(resourceId);
    const revenueSource: MarginRow['revenueSource'] = billed !== undefined ? 'BILLED' : 'CATALOG';
    const revenue = billed !== undefined ? round2(billed) : round2(a.qtySold * Number(r.rate ?? 0));
    const cogs = round2(a.cogs);
    const margin = round2(revenue - cogs);
    rows.push({
      resourceId,
      name: r.name,
      unit: r.unit,
      qtySold: round2(a.qtySold),
      revenue,
      cogs,
      margin,
      marginPct: revenue > 0 ? Math.round((margin / revenue) * 1000) / 10 : 0,
      revenueSource,
    });
  }
  return rows.sort((a, b) => b.margin - a.margin);
}

/* ── 6.3 Purchase price history vs WAC ────────────────────────────── */

export interface PurchaseHistoryRow {
  resourceId: string;
  name: string;
  unit: string;
  lastBuyRate: number;
  lastBuyDate: string | null;
  currentWac: number;
  /** currentWac − lastBuyRate (positive = landed cost above last quoted rate). */
  wacVsLastBuy: number;
}

export async function getPurchaseHistoryReport(
  companyId: string,
  userId: string,
  role: string,
): Promise<PurchaseHistoryRow[]> {
  const projectId = await resolveDefaultProject(companyId, userId, role);

  const [resources, grnLines] = await Promise.all([
    prisma.resource.findMany({
      where: { companyId, isDeleted: false },
      select: { id: true, name: true, unit: true, avgCost: true },
    }),
    prisma.goodsReceiptLine.findMany({
      where: { grn: { companyId, projectId } },
      select: { resourceId: true, unitCost: true, grn: { select: { receivedDate: true } } },
      orderBy: { grn: { receivedDate: 'desc' } },
    }),
  ]);

  const lastBuy = new Map<string, { rate: number; date: string }>();
  for (const l of grnLines) {
    if (!lastBuy.has(l.resourceId)) {
      lastBuy.set(l.resourceId, {
        rate: Number(l.unitCost),
        date: l.grn.receivedDate.toISOString().slice(0, 10),
      });
    }
  }

  const rows: PurchaseHistoryRow[] = [];
  for (const r of resources) {
    const last = lastBuy.get(r.id);
    const currentWac = Number(r.avgCost ?? 0);
    const lastBuyRate = last?.rate ?? 0;
    if (!last && currentWac <= 0) continue;
    rows.push({
      resourceId: r.id,
      name: r.name,
      unit: r.unit,
      lastBuyRate: round4(lastBuyRate),
      lastBuyDate: last?.date ?? null,
      currentWac: round4(currentWac),
      wacVsLastBuy: round2(currentWac - lastBuyRate),
    });
  }
  return rows.sort((a, b) => Math.abs(b.wacVsLastBuy) - Math.abs(a.wacVsLastBuy));
}

/* ── Estimated P&L (sales − COGS − expenses) ──────────────────────── */

export interface ProfitLossReport {
  from: string;
  to: string;
  sales: number;
  cogs: number;
  grossMargin: number;
  expenses: number;
  expensesByCategory: Record<string, number>;
  estimatedProfit: number;
  invoiceCount: number;
}

export async function getProfitLossReport(
  companyId: string,
  userId: string,
  role: string,
  opts?: { from?: string; to?: string },
): Promise<ProfitLossReport> {
  // Permission gate (default inventory project); numbers come from the shared
  // pack-period builder so IM reports match auditor books (taxable sales, CN
  // net, period sales-OUT COGS).
  await resolveDefaultProject(companyId, userId, role);
  const to = opts?.to ?? istToday();
  const from = opts?.from ?? to.slice(0, 8) + '01'; // month start default
  const { buildPackPeriodPnL } = await import('./auditor-books.service');
  return buildPackPeriodPnL(companyId, from, to);
}

export type IncomeExpenseBucket = 'day' | 'week' | 'month';

export interface IncomeExpenseSeriesPoint {
  key: string;
  label: string;
  income: number;
  expenses: number;
}

export interface IncomeExpenseSeriesReport {
  from: string;
  to: string;
  bucket: IncomeExpenseBucket;
  points: IncomeExpenseSeriesPoint[];
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

/** Monday-start ISO week key (YYYY-Www) for stable bucketing. */
function weekKey(iso: string): string {
  const d = new Date(`${iso}T12:00:00.000Z`);
  const day = d.getUTCDay() || 7; // Sun=7
  d.setUTCDate(d.getUTCDate() - day + 1);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.floor((d.getTime() - yearStart.getTime()) / 604800000) + 1;
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function bucketKey(iso: string, bucket: IncomeExpenseBucket): string {
  if (bucket === 'day') return iso;
  if (bucket === 'week') return weekKey(iso);
  return monthKey(iso);
}

function bucketLabel(key: string, bucket: IncomeExpenseBucket): string {
  if (bucket === 'day') {
    const [, m, d] = key.split('-');
    return `${Number(d)}/${Number(m)}`;
  }
  if (bucket === 'week') {
    const w = key.split('-W')[1] ?? key;
    return `W${w}`;
  }
  const [y, m] = key.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[Number(m) - 1] ?? m} ${y?.slice(2) ?? ''}`;
}

function enumerateBucketKeys(from: string, to: string, bucket: IncomeExpenseBucket): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  if (bucket === 'month') {
    let y = Number(from.slice(0, 4));
    let m = Number(from.slice(5, 7));
    const endY = Number(to.slice(0, 4));
    const endM = Number(to.slice(5, 7));
    while (y < endY || (y === endY && m <= endM)) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      keys.push(key);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
      if (keys.length > 48) break;
    }
    return keys;
  }
  let cur = from;
  while (cur <= to) {
    const k = bucketKey(cur, bucket);
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
    cur = addDays(cur, 1);
    if (keys.length > 400) break;
  }
  const endKey = bucketKey(to, bucket);
  if (!seen.has(endKey)) keys.push(endKey);
  return keys;
}

/**
 * Income vs expense time series for IM dashboard charts.
 * Income = invoice subtotals − credit notes (by date); expenses = cash-book EXPENSE.
 */
export async function getIncomeExpenseSeries(
  companyId: string,
  userId: string,
  role: string,
  opts?: { from?: string; to?: string; bucket?: IncomeExpenseBucket },
): Promise<IncomeExpenseSeriesReport> {
  await resolveDefaultProject(companyId, userId, role);
  const to = opts?.to ?? istToday();
  const from = opts?.from ?? `${to.slice(0, 8)}01`;
  const bucket: IncomeExpenseBucket =
    opts?.bucket === 'day' || opts?.bucket === 'week' || opts?.bucket === 'month'
      ? opts.bucket
      : 'month';

  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T23:59:59.999Z`);

  const [invoices, creditNotes, expenseEntries] = await Promise.all([
    prisma.invoice.findMany({
      where: { companyId, invoiceDate: { gte: start, lte: end }, status: { not: 'DRAFT' } },
      select: { invoiceDate: true, subtotal: true },
    }),
    prisma.creditNote.findMany({
      where: { companyId, status: 'ISSUED', creditDate: { gte: start, lte: end } },
      select: { creditDate: true, subtotal: true },
    }),
    prisma.inventoryCashBookEntry.findMany({
      where: { companyId, entryType: 'EXPENSE', entryDate: { gte: start, lte: end } },
      select: { entryDate: true, amount: true },
    }),
  ]);

  const incomeMap = new Map<string, number>();
  const expenseMap = new Map<string, number>();

  for (const i of invoices) {
    const iso = i.invoiceDate.toISOString().slice(0, 10);
    const k = bucketKey(iso, bucket);
    incomeMap.set(k, (incomeMap.get(k) ?? 0) + Number(i.subtotal));
  }
  for (const c of creditNotes) {
    const iso = c.creditDate.toISOString().slice(0, 10);
    const k = bucketKey(iso, bucket);
    incomeMap.set(k, (incomeMap.get(k) ?? 0) - Number(c.subtotal));
  }
  for (const e of expenseEntries) {
    const iso = e.entryDate.toISOString().slice(0, 10);
    const k = bucketKey(iso, bucket);
    expenseMap.set(k, (expenseMap.get(k) ?? 0) + Number(e.amount));
  }

  const keys = enumerateBucketKeys(from, to, bucket);
  const points: IncomeExpenseSeriesPoint[] = keys.map((key) => ({
    key,
    label: bucketLabel(key, bucket),
    income: round2(Math.max(0, incomeMap.get(key) ?? 0)),
    expenses: round2(expenseMap.get(key) ?? 0),
  }));

  return { from, to, bucket, points };
}

/** Build an Excel workbook buffer for a named analytics report. */
export async function buildAnalyticsExcel(
  companyId: string,
  userId: string,
  role: string,
  report: 'pnl' | 'margin' | 'stock-health' | 'expenses',
  opts?: { from?: string; to?: string; days?: number },
): Promise<{ buffer: Buffer; filename: string }> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BuildFlow';
  const to = opts?.to ?? istToday();
  const from = opts?.from ?? to.slice(0, 8) + '01';

  if (report === 'pnl') {
    const pnl = await getProfitLossReport(companyId, userId, role, { from, to });
    const sheet = wb.addWorksheet('P&L');
    sheet.addRow(['From', pnl.from]);
    sheet.addRow(['To', pnl.to]);
    sheet.addRow([]);
    sheet.addRow(['Sales', pnl.sales]);
    sheet.addRow(['COGS', pnl.cogs]);
    sheet.addRow(['Gross margin', pnl.grossMargin]);
    sheet.addRow(['Expenses', pnl.expenses]);
    sheet.addRow(['Estimated profit', pnl.estimatedProfit]);
    sheet.addRow(['Orders (invoices)', pnl.invoiceCount]);
    sheet.addRow([]);
    sheet.addRow(['Category', 'Amount']);
    for (const [cat, amt] of Object.entries(pnl.expensesByCategory)) {
      sheet.addRow([cat, amt]);
    }
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, filename: `pnl-${pnl.from}-${pnl.to}.xlsx` };
  }

  if (report === 'margin') {
    const rows = await getMarginReport(companyId, userId, role);
    const sheet = wb.addWorksheet('Margins');
    sheet.addRow(['Item', 'Unit', 'Qty sold', 'Revenue', 'COGS', 'Margin', 'Margin %']);
    for (const r of rows) {
      sheet.addRow([r.name, r.unit, r.qtySold, r.revenue, r.cogs, r.margin, r.marginPct]);
    }
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, filename: `margins-${to}.xlsx` };
  }

  if (report === 'expenses') {
    const { getExpensesByCategory } = await import('./cash-book.service');
    const data = await getExpensesByCategory(companyId, from, to);
    const sheet = wb.addWorksheet('Expenses');
    sheet.addRow(['From', data.from]);
    sheet.addRow(['To', data.to]);
    sheet.addRow(['Total', data.total]);
    sheet.addRow([]);
    sheet.addRow(['Category', 'Amount']);
    for (const [cat, amt] of Object.entries(data.byCategory)) {
      sheet.addRow([cat, amt]);
    }
    sheet.addRow([]);
    sheet.addRow(['Date', 'Description', 'Category', 'Amount', 'Mode']);
    for (const e of data.entries) {
      sheet.addRow([
        String(e.entryDate).slice(0, 10),
        e.description,
        e.category ?? 'OTHER',
        e.amount,
        e.paymentMode,
      ]);
    }
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, filename: `expenses-${from}-${to}.xlsx` };
  }

  // stock-health
  const rows = await getStockHealthReport(companyId, userId, role, {
    days: opts?.days ?? 90,
  });
  const sheet = wb.addWorksheet('Stock health');
  sheet.addRow(['Item', 'Unit', 'On hand', 'Unit cost', 'Value', 'Days since out', 'Class']);
  for (const r of rows) {
    sheet.addRow([
      r.name,
      r.unit,
      r.onHand,
      r.unitCost,
      r.value,
      r.daysSinceLastOut ?? '',
      r.classification,
    ]);
  }
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, filename: `stock-health-${to}.xlsx` };
}

