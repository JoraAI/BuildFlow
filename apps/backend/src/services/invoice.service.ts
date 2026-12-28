/**
 * BuildFlow - Invoice service (GST-compliant invoicing).
 */
import { Decimal } from '@prisma/client/runtime/library';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { logger } from '../config/logger';
import {
  calculateGST,
  lineAmount,
  sumAmounts,
  round2,
  resolveCgstSgstRates,
} from './gst.service';
import {
  invoiceCounterType,
  nextSequentialNumber,
  nextSequentialNumberTx,
} from '../lib/id-generator';
// INVENTORY_HORIZONTAL_PLATFORM (Phase 9.1): customer price overrides on sales lines.
import { resolveEffectiveRates } from './price-list.service';
import { resolveCustomerIdByName } from './party.service';
import { auditAutoCashBookPost, postAutoInventoryCashBook } from './cash-book.service';

export type InvoicePaymentRecord = {
  id: string;
  projectId: string;
  status: 'DRAFT' | 'SENT' | 'PAID' | 'OVERDUE';
  paidAmount: number;
  customerId: string | null;
};
import {
  CHECKOUT_MAILROOM_NOTES_MARKER,
  businessDateFromInstant,
  parseDateOnlyToDate,
  todayDateOnly,
  type CreateInvoiceInput,
  type RecordPaymentInput,
  type Role,
  type UpdateInvoiceInput,
} from '@buildflow/shared';
import {
  assertCanViewProject,
  getAccessibleProjectIds,
} from '../middleware/project-access.middleware';

export type ProjectAccessCtx = { userId: string; role: Role };

/**
 * Roll header GST from per-line rates (supports mixed SAC rates on RA/works bills).
 * Sheet discount scales each line's taxable share before tax.
 */
function calculateGstAcrossLines(opts: {
  lines: Array<{ amount: number; gstRate?: number | null }>;
  taxable: number;
  headerGstRate: number;
  tdsEnabled: boolean;
  tdsRate: number;
  companyState: string;
  clientState?: string | null;
  taxMode?: 'GST' | 'NON_GST' | null;
  cgstRate?: number | null;
  sgstRate?: number | null;
}): ReturnType<typeof calculateGST> & {
  effectiveGstRate: number;
  cgstRate: number | null;
  sgstRate: number | null;
} {
  const taxMode = opts.taxMode === 'NON_GST' ? 'NON_GST' : 'GST';
  if (taxMode === 'NON_GST') {
    const g = calculateGST({
      subtotal: opts.taxable,
      gstRate: 0,
      tdsEnabled: opts.tdsEnabled,
      tdsRate: opts.tdsRate,
      companyState: opts.companyState,
      clientState: opts.clientState ?? undefined,
      taxMode: 'NON_GST',
    });
    return { ...g, effectiveGstRate: 0, cgstRate: null, sgstRate: null };
  }

  const lineSum = opts.lines.reduce((s, l) => s + l.amount, 0);
  const headerSplit = resolveCgstSgstRates(opts.headerGstRate, opts.cgstRate, opts.sgstRate);
  const useHeaderSplit =
    opts.cgstRate != null ||
    opts.sgstRate != null ||
    opts.lines.every(
      (l) =>
        l.gstRate == null ||
        !Number.isFinite(Number(l.gstRate)) ||
        Number(l.gstRate) === opts.headerGstRate,
    );

  if (opts.lines.length === 0 || lineSum <= 0 || useHeaderSplit) {
    const g = calculateGST({
      subtotal: opts.taxable,
      gstRate: headerSplit.gstRate,
      tdsEnabled: opts.tdsEnabled,
      tdsRate: opts.tdsRate,
      companyState: opts.companyState,
      clientState: opts.clientState ?? undefined,
      cgstRate: headerSplit.cgstRate,
      sgstRate: headerSplit.sgstRate,
      taxMode: 'GST',
    });
    return {
      ...g,
      effectiveGstRate: headerSplit.gstRate,
      cgstRate: g.isIntraState ? headerSplit.cgstRate : null,
      sgstRate: g.isIntraState ? headerSplit.sgstRate : null,
    };
  }

  const scale = opts.taxable / lineSum;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;
  const rates = new Set<number>();

  for (const li of opts.lines) {
    const rate =
      li.gstRate != null && Number.isFinite(Number(li.gstRate))
        ? Number(li.gstRate)
        : opts.headerGstRate;
    rates.add(rate);
    const lineTaxable = round2(li.amount * scale);
    const g = calculateGST({
      subtotal: lineTaxable,
      gstRate: rate,
      tdsEnabled: false,
      tdsRate: 0,
      companyState: opts.companyState,
      clientState: opts.clientState ?? undefined,
      taxMode: 'GST',
    });
    cgstAmount = round2(cgstAmount + g.cgstAmount);
    sgstAmount = round2(sgstAmount + g.sgstAmount);
    igstAmount = round2(igstAmount + g.igstAmount);
  }

  const gstAmount = round2(cgstAmount + sgstAmount + igstAmount);
  const tdsAmount = opts.tdsEnabled ? round2((opts.taxable * opts.tdsRate) / 100) : 0;
  const netPayable = round2(opts.taxable + gstAmount - tdsAmount);
  const effectiveGstRate = rates.size === 1 ? [...rates][0]! : opts.headerGstRate;
  const sample = calculateGST({
    subtotal: opts.taxable,
    gstRate: effectiveGstRate,
    tdsEnabled: false,
    tdsRate: 0,
    companyState: opts.companyState,
    clientState: opts.clientState ?? undefined,
    taxMode: 'GST',
  });
  const split = resolveCgstSgstRates(effectiveGstRate);

  return {
    subtotal: round2(opts.taxable),
    cgstAmount,
    sgstAmount,
    igstAmount,
    gstAmount,
    tdsAmount,
    netPayable,
    isIntraState: sample.isIntraState,
    effectiveGstRate,
    cgstRate: sample.isIntraState ? split.cgstRate : null,
    sgstRate: sample.isIntraState ? split.sgstRate : null,
  };
}

async function applyProjectListScope(
  companyId: string,
  access: ProjectAccessCtx,
  where: Record<string, unknown>,
  projectId?: string,
): Promise<'ok' | 'empty'> {
  if (projectId) {
    await assertCanViewProject(companyId, access.userId, access.role, projectId);
    where.projectId = projectId;
    return 'ok';
  }
  const ids = await getAccessibleProjectIds(companyId, access.userId, access.role);
  if (ids === null) return 'ok';
  if (ids.length === 0) return 'empty';
  where.projectId = { in: ids };
  return 'ok';
}

type InvoiceLineLike = CreateInvoiceInput['lineItems'][number];

/**
 * Copy catalog HSN/unit onto invoice lines that linked a resource but omitted
 * those fields (checkout and SO→invoice historically dropped HSN).
 */
async function enrichInvoiceLinesFromCatalog<T extends InvoiceLineLike>(
  companyId: string,
  lines: T[],
): Promise<T[]> {
  const ids = [
    ...new Set(lines.map((li) => li.resourceId).filter((id): id is string => !!id)),
  ];
  if (ids.length === 0) return lines;

  const resources = await prisma.resource.findMany({
    where: { id: { in: ids }, companyId },
    select: { id: true, hsnSacCode: true, unit: true, gstRate: true },
  });
  const byId = new Map(resources.map((r) => [r.id, r]));

  return lines.map((li) => {
    if (!li.resourceId) return li;
    const resource = byId.get(li.resourceId);
    if (!resource) return li;
    const hsn =
      (li.hsnSacCode && String(li.hsnSacCode).trim()) || resource.hsnSacCode || undefined;
    const unit = (li.unit && String(li.unit).trim()) || resource.unit;
    const gstRate =
      li.gstRate != null && Number.isFinite(Number(li.gstRate))
        ? Number(li.gstRate)
        : Number(resource.gstRate) || 0;
    return { ...li, hsnSacCode: hsn, unit, gstRate };
  });
}

/** Sheet discount: prefer amount when both set inconsistently; else pct × lineSum. */
export function resolveSheetDiscount(
  lineSum: number,
  discountPct?: number | null,
  discountAmount?: number | null,
): { discountPct: number; discountAmount: number; taxable: number } {
  const pct = discountPct != null && Number.isFinite(Number(discountPct)) ? Number(discountPct) : 0;
  let amount =
    discountAmount != null && Number.isFinite(Number(discountAmount))
      ? Number(discountAmount)
      : 0;
  if (amount <= 0 && pct > 0) {
    amount = round2((lineSum * pct) / 100);
  } else if (amount > 0 && pct <= 0 && lineSum > 0) {
    // derive display pct from absolute amount
  }
  amount = Math.min(Math.max(0, amount), lineSum);
  const derivedPct =
    pct > 0 ? Math.min(100, pct) : lineSum > 0 ? round2((amount / lineSum) * 100) : 0;
  return {
    discountPct: derivedPct,
    discountAmount: amount,
    taxable: round2(lineSum - amount),
  };
}

/**
 * Recompute DRAFT invoice money fields from current line items using per-line GST
 * (same math as create/update). Used when challan / pre-send returns shrink billed qty
 * before the invoice is filed (Send).
 */
export async function recalculateDraftInvoiceTotals(
  tx: Prisma.TransactionClient,
  companyId: string,
  invoiceId: string,
) {
  const inv = await tx.invoice.findFirst({
    where: { id: invoiceId, companyId, status: { in: ['DRAFT', 'SENT', 'OVERDUE'] } },
    include: { lineItems: true },
  });
  if (!inv) return null;

  const company = await tx.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { state: true },
  });

  const lineSum = sumAmounts(inv.lineItems.map((li) => Number(li.amount)));
  // Prefer stored pct so shrinking lines re-derives discountAmount from pct.
  const sheetDiscount = resolveSheetDiscount(lineSum, Number(inv.discountPct) || 0, null);
  const taxable = sheetDiscount.taxable;
  const retentionPct = Number(inv.retentionPct ?? 0);
  const retentionAmount = round2((taxable * retentionPct) / 100);
  const tdsEnabled = Number(inv.tdsRate ?? 0) > 0;
  const tdsRate = Number(inv.tdsRate ?? 0);

  const gst = calculateGstAcrossLines({
    lines: inv.lineItems.map((li) => ({
      amount: Number(li.amount),
      gstRate: Number(li.gstRate),
    })),
    taxable,
    headerGstRate: Number(inv.gstRate) || 18,
    tdsEnabled,
    tdsRate,
    companyState: company.state,
    clientState: inv.clientState,
  });

  const total = round2(gst.netPayable - retentionAmount);
  const currentCertifiedTotal = taxable;
  let cumulativeCertifiedTotal = Number(inv.cumulativeCertifiedTotal);
  if (inv.invoiceType === 'RUNNING_ACCOUNT') {
    cumulativeCertifiedTotal = round2(Number(inv.previousCertifiedTotal) + currentCertifiedTotal);
  }

  return tx.invoice.update({
    where: { id: invoiceId },
    data: {
      subtotal: lineSum,
      discountPct: sheetDiscount.discountPct,
      discountAmount: sheetDiscount.discountAmount,
      gstRate: gst.effectiveGstRate,
      gstAmount: gst.gstAmount,
      cgstAmount: gst.cgstAmount,
      sgstAmount: gst.sgstAmount,
      igstAmount: gst.igstAmount,
      tdsAmount: gst.tdsAmount,
      retentionAmount,
      currentCertifiedTotal,
      cumulativeCertifiedTotal,
      total,
    },
  });
}

/**
 * Prevent RA invoices from certifying more than (executed − already billed).
 * Lines without boqItemId are skipped (free-text RA lines).
 */
async function getRaBilledQtyByBoq(
  companyId: string,
  projectId: string,
  boqIds: string[],
  excludeInvoiceId?: string,
): Promise<Map<string, number>> {
  const billedByBoq = new Map<string, number>();
  if (boqIds.length === 0) return billedByBoq;

  const invoiceLines = await prisma.invoiceLineItem.findMany({
    where: {
      boqItemId: { in: boqIds },
      invoice: {
        projectId,
        companyId,
        invoiceType: 'RUNNING_ACCOUNT',
        status: { not: 'DRAFT' },
        ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}),
      },
    },
    select: { boqItemId: true, cumulativeQty: true },
  });
  for (const line of invoiceLines) {
    if (!line.boqItemId) continue;
    billedByBoq.set(
      line.boqItemId,
      Math.max(billedByBoq.get(line.boqItemId) ?? 0, Number(line.cumulativeQty)),
    );
  }
  return billedByBoq;
}

async function assertRaLinesWithinBillable(
  companyId: string,
  projectId: string,
  lines: Array<{
    boqItemId?: string;
    currentQty?: number;
    quantity: number;
    cumulativeQty?: number;
  }>,
  excludeInvoiceId?: string,
): Promise<void> {
  const boqIds = [
    ...new Set(lines.map((l) => l.boqItemId).filter((id): id is string => Boolean(id))),
  ];
  if (boqIds.length === 0) return;
  // RA / BOQ billable checks are construction ERP-only.
  void companyId;
  void projectId;
  void excludeInvoiceId;
  throw new Error('Not available on enterprise IM branch');
}

export interface InvoiceListItem {
  id: string;
  invoiceNumber: string;
  clientName: string;
  invoiceDate: Date;
  dueDate: Date;
  status: string;
  invoiceType: string;
  raSequence: number | null;
  retentionPct: number;
  subtotal: number;
  discountPct?: number;
  discountAmount?: number;
  gstAmount: number;
  tdsAmount: number;
  total: number;
  paidAmount: number;
  stockMovementId?: string | null;
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 2.1): sales order link surfaced on the
  // list so SO → challan → invoice chains are visible in the mobile UI/tests.
  salesOrderId?: string | null;
  project: { id: string; name: string };
}

function toNum(d: Decimal | null | undefined): number {
  return d ? Number(d) : 0;
}

function serialize(inv: {
  id: string;
  invoiceNumber: string;
  clientName: string;
  clientGstin: string | null;
  invoiceDate: Date;
  dueDate: Date;
  status: string;
  subtotal: Decimal;
  discountPct?: Decimal;
  discountAmount?: Decimal;
  gstRate: Decimal;
  gstAmount: Decimal;
  cgstAmount: Decimal;
  sgstAmount: Decimal;
  igstAmount: Decimal;
  taxMode?: string | null;
  cgstRate?: Decimal | null;
  sgstRate?: Decimal | null;
  tdsRate: Decimal;
  tdsAmount: Decimal;
  total: Decimal;
  paidAmount: Decimal;
  notes: string | null;
  stockMovementId?: string | null;
  invoiceType?: string;
  raSequence?: number | null;
  milestoneLabel?: string | null;
  retentionPct?: Decimal;
  retentionAmount?: Decimal;
  previousCertifiedTotal?: Decimal;
  currentCertifiedTotal?: Decimal;
  cumulativeCertifiedTotal?: Decimal;
  clientState?: string | null;
  clientAddress?: string | null;
  clientPhone?: string | null;
  customerId?: string | null;
  project: { id: string; name: string; clientName?: string };
  lineItems: Array<{
    id: string;
    description: string;
    quantity: Decimal;
    unit: string;
    rate: Decimal;
    amount: Decimal;
    gstRate: Decimal;
    hsnSacCode: string | null;
    // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): optional catalog link.
    resourceId: string | null;
    previousQty?: Decimal;
    currentQty?: Decimal;
    cumulativeQty?: Decimal;
    certifiedAmount?: Decimal;
  }>;
}) {
  return {
    id: inv.id,
    invoiceNumber: inv.invoiceNumber,
    clientName: inv.clientName,
    clientGstin: inv.clientGstin,
    clientState: inv.clientState ?? null,
    // INVENTORY_UX_POLISH (D6): optional buyer contact details in responses.
    clientAddress: inv.clientAddress ?? null,
    clientPhone: inv.clientPhone ?? null,
    customerId: inv.customerId ?? null,
    invoiceDate: inv.invoiceDate,
    dueDate: inv.dueDate,
    status: inv.status,
    invoiceType: inv.invoiceType ?? 'STANDARD',
    raSequence: inv.raSequence ?? null,
    milestoneLabel: inv.milestoneLabel ?? null,
    retentionPct: toNum(inv.retentionPct),
    retentionAmount: toNum(inv.retentionAmount),
    previousCertifiedTotal: toNum(inv.previousCertifiedTotal),
    currentCertifiedTotal: toNum(inv.currentCertifiedTotal),
    cumulativeCertifiedTotal: toNum(inv.cumulativeCertifiedTotal),
    subtotal: toNum(inv.subtotal),
    discountPct: toNum(inv.discountPct),
    discountAmount: toNum(inv.discountAmount),
    gstRate: toNum(inv.gstRate),
    gstAmount: toNum(inv.gstAmount),
    cgstAmount: toNum(inv.cgstAmount),
    sgstAmount: toNum(inv.sgstAmount),
    igstAmount: toNum(inv.igstAmount),
    taxMode: (inv.taxMode as 'GST' | 'NON_GST' | undefined) ?? 'GST',
    cgstRate: inv.cgstRate == null ? null : toNum(inv.cgstRate),
    sgstRate: inv.sgstRate == null ? null : toNum(inv.sgstRate),
    tdsRate: toNum(inv.tdsRate),
    tdsAmount: toNum(inv.tdsAmount),
    total: toNum(inv.total),
    paidAmount: toNum(inv.paidAmount),
    notes: inv.notes,
    stockMovementId: inv.stockMovementId ?? null,
    projectId: inv.project.id,
    project: inv.project,
    lineItems: inv.lineItems.map((li) => ({
      id: li.id,
      description: li.description,
      quantity: toNum(li.quantity),
      unit: li.unit,
      rate: toNum(li.rate),
      amount: toNum(li.amount),
      gstRate: toNum(li.gstRate),
      hsnSacCode: li.hsnSacCode,
      resourceId: li.resourceId,
      previousQty: toNum(li.previousQty),
      currentQty: toNum(li.currentQty),
      cumulativeQty: toNum(li.cumulativeQty),
      certifiedAmount: toNum(li.certifiedAmount),
    })),
  };
}

async function getCompanyState(companyId: string): Promise<string> {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) throw ApiError.notFound('Company');
  return company.state;
}

export async function listInvoices(
  companyId: string,
  access: ProjectAccessCtx,
  projectId?: string,
  status?: string,
  filters?: { salesOrderId?: string; deliveryChallanId?: string },
): Promise<InvoiceListItem[]> {
  const where: Record<string, unknown> = { companyId };
  if ((await applyProjectListScope(companyId, access, where, projectId)) === 'empty') {
    return [];
  }
  if (status) where.status = status;
  if (filters?.salesOrderId) where.salesOrderId = filters.salesOrderId;
  if (filters?.deliveryChallanId) where.deliveryChallanId = filters.deliveryChallanId;

  const invoices = await prisma.invoice.findMany({
    where,
    orderBy: { invoiceDate: 'desc' },
    include: { project: { select: { id: true, name: true } } },
  });
  return invoices.map((i) => ({
    id: i.id,
    invoiceNumber: i.invoiceNumber,
    clientName: i.clientName,
    invoiceDate: i.invoiceDate,
    dueDate: i.dueDate,
    status: i.status,
    invoiceType: i.invoiceType,
    raSequence: i.raSequence,
    retentionPct: toNum(i.retentionPct),
    subtotal: toNum(i.subtotal),
    gstAmount: toNum(i.gstAmount),
    tdsAmount: toNum(i.tdsAmount),
    total: toNum(i.total),
    paidAmount: toNum(i.paidAmount),
    stockMovementId: i.stockMovementId,
    salesOrderId: i.salesOrderId,
    project: i.project,
  }));
}

export async function getInvoice(companyId: string, id: string, access: ProjectAccessCtx) {
  const inv = await prisma.invoice.findFirst({
    where: { id, companyId },
    include: {
      project: { select: { id: true, name: true, clientName: true } },
      lineItems: { orderBy: { id: 'asc' } },
    },
  });
  if (!inv) throw ApiError.notFound('Invoice');
  await assertCanViewProject(companyId, access.userId, access.role, inv.projectId);
  return serialize(inv);
}

/**
 * FIX (FIN-H4): Wrap the entire RA sequence lookup + invoice create in a
 * $transaction so two concurrent RA invoice creations can't produce duplicate
 * raSequence values or incorrect previousCertifiedTotal. Also compute retention
 * on the current certified delta (currentCertifiedTotal), not the cumulative -
 * retention is held back from THIS payment, not re-deducted from prior totals.
 */
export async function createInvoice(
  companyId: string,
  userId: string,
  role: Role | string,
  input: CreateInvoiceInput,
) {
  await assertCanViewProject(companyId, userId, role as Role, input.projectId);
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, companyId },
  });
  if (!project) throw ApiError.notFound('Project');

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.1): customer must belong to this company.
  if (input.customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: input.customerId, companyId },
      select: { id: true },
    });
    if (!customer) throw ApiError.notFound('Customer not found');
  }

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): every optional resource link on an
  // invoice line must resolve to a catalog item of this company.
  const linkedResourceIds = input.lineItems.map((li) => li.resourceId).filter((id): id is string => !!id);
  if (linkedResourceIds.length > 0) {
    const found = await prisma.resource.count({
      where: { id: { in: linkedResourceIds }, companyId },
    });
    if (found !== linkedResourceIds.length) {
      throw ApiError.badRequest('One or more line items reference an item outside this company\'s catalog.');
    }
  }

  // Backfill HSN (and blank unit) from catalog when the caller linked a resource
  // but omitted tax codes — checkout / SO→invoice historically dropped HSN.
  const enrichedInput: CreateInvoiceInput = {
    ...input,
    lineItems: await enrichInvoiceLinesFromCatalog(companyId, input.lineItems),
  };
  input = enrichedInput;

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 2.5): customer credit-limit policy.
  // WARN (default) surfaces a non-blocking warning; BLOCK rejects the invoice.
  let creditLimitWarning: string | null = null;
  if (input.customerId) {
    const [customer, company] = await Promise.all([
      prisma.customer.findUnique({
        where: { id: input.customerId },
        select: { creditLimit: true, name: true },
      }),
      prisma.company.findUnique({
        where: { id: companyId },
        select: { creditLimitPolicy: true },
      }),
    ]);
    const limit = Number(customer?.creditLimit ?? 0);
    if (limit > 0) {
      const open = await prisma.invoice.aggregate({
        where: { companyId, customerId: input.customerId, status: { in: ['SENT', 'PAID', 'OVERDUE'] } },
        _sum: { total: true, paidAmount: true },
      });
      const outstanding = Math.max(0, Number(open._sum.total ?? 0) - Number(open._sum.paidAmount ?? 0));
      const projected =
        input.lineItems.reduce((s, li) => s + lineAmount(li.quantity, li.rate), 0) *
        (1 + (input.gstRate ?? 18) / 100);
      if (outstanding + projected > limit) {
        const msg = `${customer!.name} is over the credit limit: outstanding ${outstanding.toFixed(2)} + this invoice ${projected.toFixed(2)} > limit ${limit.toFixed(2)}.`;
        if (company?.creditLimitPolicy === 'BLOCK') {
          throw ApiError.unprocessable(msg);
        }
        creditLimitWarning = msg;
      }
    }
  }

  const companyState = await getCompanyState(companyId);
  const invoiceType = input.invoiceType ?? 'STANDARD';

  if (invoiceType === 'RUNNING_ACCOUNT') {
    await assertRaLinesWithinBillable(companyId, input.projectId, input.lineItems);
  }

  const raBoqIds =
    invoiceType === 'RUNNING_ACCOUNT'
      ? [
          ...new Set(
            input.lineItems.map((li) => li.boqItemId).filter((id): id is string => Boolean(id)),
          ),
        ]
      : [];
  const raBilledByBoq =
    invoiceType === 'RUNNING_ACCOUNT'
      ? await getRaBilledQtyByBoq(companyId, input.projectId, raBoqIds)
      : new Map<string, number>();

  // FIX (NR-23): Catch P2002 (unique constraint violation on invoice number or
  // RA sequence partial index) and return a clean 409 instead of hanging.
  try {
    const created = await prisma.$transaction(async (tx) => {
    // INVENTORY_HORIZONTAL_PLATFORM (Phase 9.1): customer price-list override for
    // lines left at ₹0 when a resource is linked.
    const customerRateById = await resolveEffectiveRates(
      companyId,
      input.customerId ?? null,
      input.lineItems.filter((li) => li.rate <= 0 && li.resourceId).map((li) => li.resourceId!),
    );
    let lineAmounts = input.lineItems.map((li) => {
      const rate = li.rate > 0 ? li.rate : li.resourceId ? customerRateById.get(li.resourceId) ?? li.rate : li.rate;
      if (invoiceType === 'RUNNING_ACCOUNT') {
        const currentQty = li.currentQty ?? li.quantity;
        const priorBilled = li.boqItemId ? (raBilledByBoq.get(li.boqItemId) ?? 0) : 0;
        const cumulativeQty = li.cumulativeQty ?? priorBilled + currentQty;
        const amount = lineAmount(currentQty, rate);
        return {
          ...li,
          rate,
          quantity: currentQty,
          currentQty,
          previousQty: li.previousQty ?? priorBilled,
          cumulativeQty,
          certifiedAmount: amount,
          amount,
        };
      }
      const amount = lineAmount(li.quantity, rate);
      return { ...li, rate, amount, certifiedAmount: amount };
    });

    const lineSum = sumAmounts(lineAmounts.map((li) => li.amount));
    const sheetDiscount = resolveSheetDiscount(lineSum, input.discountPct, input.discountAmount);
    const subtotal = lineSum;

    let previousCertifiedTotal = 0;
    let raSequence = input.raSequence;
    if (invoiceType === 'RUNNING_ACCOUNT') {
      // FIX (NR-23): The partial unique index on (project_id, ra_sequence)
      // counts ALL non-null values - including DRAFT invoices. Previously the
      // max was computed over non-DRAFT only, so re-running the test produced
      // a DRAFT with the same raSequence as the previous run's DRAFT → P2002.
      // Now compute max over ALL RA invoices (incl. DRAFT) for the sequence,
      // but compute previousCertifiedTotal from certified (non-DRAFT) bills only.
      const seqMax = await tx.invoice.aggregate({
        where: { projectId: input.projectId, companyId, invoiceType: 'RUNNING_ACCOUNT', raSequence: { not: null } },
        _max: { raSequence: true },
      });
      if (raSequence == null) {
        raSequence = (seqMax._max.raSequence ?? 0) + 1;
      }
      // previousCertifiedTotal: only from certified (non-DRAFT) invoices.
      const prev = await tx.invoice.findMany({
        where: { projectId: input.projectId, companyId, invoiceType: 'RUNNING_ACCOUNT', status: { not: 'DRAFT' } },
        select: { cumulativeCertifiedTotal: true, raSequence: true },
        orderBy: { raSequence: 'desc' },
        take: 1,
      });
      previousCertifiedTotal = prev[0] ? Number(prev[0].cumulativeCertifiedTotal) : 0;
    }

    // GST / retention on taxable (after sheet discount). RA still uses certified line sum as base when no discount.
    const currentCertifiedTotal = sheetDiscount.taxable;
    const cumulativeCertifiedTotal = round2(previousCertifiedTotal + currentCertifiedTotal);
    const retentionPct = input.retentionPct ?? 0;
    // FIX (FIN-H4): Retention applies to the CURRENT certified amount (this bill's
    // portion), not the cumulative total. Prior bills already had their retention deducted.
    const retentionAmount = round2((currentCertifiedTotal * retentionPct) / 100);

    const taxMode = input.taxMode === 'NON_GST' ? 'NON_GST' : 'GST';
    const lineGstRates =
      taxMode === 'NON_GST'
        ? lineAmounts.map((li) => ({ ...li, gstRate: 0 }))
        : lineAmounts;

    // C2: header GST = sum of per-line GST (mixed rates), not a single header rate.
    const gst = calculateGstAcrossLines({
      lines: lineGstRates.map((li) => ({ amount: li.amount, gstRate: li.gstRate })),
      taxable: currentCertifiedTotal,
      headerGstRate: taxMode === 'NON_GST' ? 0 : input.gstRate,
      tdsEnabled: input.tdsEnabled,
      tdsRate: input.tdsRate,
      companyState,
      clientState: input.clientState,
      taxMode,
      cgstRate: taxMode === 'NON_GST' ? null : input.cgstRate,
      sgstRate: taxMode === 'NON_GST' ? null : input.sgstRate,
    });

    const totalAfterRetention = round2(gst.netPayable - retentionAmount);

    // FIX (R2-13): Use the tx-bound counter so the invoice number increment
    // participates in the same transaction as the invoice create.
    // GST → INV-; Non-GST (Bill of Supply) → BS-.
    const invoiceNumber =
      input.invoiceNumber ||
      (await nextSequentialNumberTx(tx, companyId, invoiceCounterType(taxMode)));

    return tx.invoice.create({
      data: {
        projectId: input.projectId,
        companyId,
        invoiceNumber,
        clientName: input.clientName,
        // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.1): optional party-master link.
        ...(input.customerId ? { customerId: input.customerId } : {}),
        // INVENTORY_HORIZONTAL_PLATFORM (Phase 2.1): optional sales-order link.
        ...(input.salesOrderId ? { salesOrderId: input.salesOrderId } : {}),
        ...(input.deliveryChallanId ? { deliveryChallanId: input.deliveryChallanId } : {}),
        ...(input.deliveryRunId ? { deliveryRunId: input.deliveryRunId } : {}),
        clientGstin: input.clientGstin,
        // FIX (FIN-H3): Persist clientState at create time so edits keep it.
        clientState: input.clientState ?? null,
        // INVENTORY_UX_POLISH (D6): optional buyer contact details.
        clientAddress: input.clientAddress ?? null,
        clientPhone: input.clientPhone ?? null,
        invoiceDate: input.invoiceDate,
        dueDate: input.dueDate,
        status: 'DRAFT',
        invoiceType,
        raSequence,
        milestoneLabel: input.milestoneLabel,
        retentionPct,
        retentionAmount,
        previousCertifiedTotal,
        currentCertifiedTotal,
        cumulativeCertifiedTotal,
        subtotal,
        discountPct: sheetDiscount.discountPct,
        discountAmount: sheetDiscount.discountAmount,
        taxMode,
        gstRate: gst.effectiveGstRate,
        gstAmount: gst.gstAmount,
        cgstAmount: gst.cgstAmount,
        sgstAmount: gst.sgstAmount,
        igstAmount: gst.igstAmount,
        cgstRate: gst.cgstRate,
        sgstRate: gst.sgstRate,
        tdsRate: input.tdsEnabled ? input.tdsRate : 0,
        tdsAmount: gst.tdsAmount,
        total: totalAfterRetention,
        paidAmount: 0,
        notes: input.notes,
        lineItems: {
          create: lineGstRates.map((li) => ({
            boqItemId: li.boqItemId,
            // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): optional catalog link.
            resourceId: li.resourceId,
            ...(li.salesOrderLineId ? { salesOrderLineId: li.salesOrderLineId } : {}),
            description: li.description,
            quantity: li.quantity,
            unit: li.unit,
            rate: li.rate,
            amount: li.amount,
            gstRate: li.gstRate,
            hsnSacCode: li.hsnSacCode,
            previousQty: li.previousQty ?? 0,
            currentQty: li.currentQty ?? li.quantity,
            cumulativeQty: li.cumulativeQty ?? li.quantity,
            certifiedAmount: li.certifiedAmount ?? li.amount,
          })),
        },
      },
      include: {
        project: { select: { id: true, name: true } },
        lineItems: true,
      },
    });
    }); // end $transaction
    return creditLimitWarning ? { ...created, creditLimitWarning } : created;
  } catch (err) {
    // FIX (NR-23): P2002 = unique constraint violation (invoice number or RA
    // sequence partial index). Surface as a clean 409, not a 30s hang/retry.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw ApiError.conflict(
        'This invoice number or RA sequence already exists (possible concurrent edit). Please retry.',
      );
    }
    throw err;
  }
}

/**
 * FIX (FIN-H3/NR-5): On update:
 * 1. Persist + default `clientState`: use the request value if provided, else
 *    the invoice's stored `clientState`, else fall back to undefined (which
 *    calculateGST treats as inter-state). Previously clientState was never
 *    stored, so every edit flipped CGST/SGST → IGST.
 * 2. Re-apply retention for ALL invoice types (NR-5): previously only
 *    RUNNING_ACCOUNT re-deducted retention on update, so editing a STANDARD
 *    invoice that had retention wrote retentionAmount: 0 and inflated total.
 * 3. Recompute RA cumulative fields when invoiceType is RUNNING_ACCOUNT.
 */
export async function updateInvoice(
  companyId: string,
  id: string,
  access: ProjectAccessCtx,
  input: UpdateInvoiceInput,
) {
  const inv = await prisma.invoice.findFirst({ where: { id, companyId } });
  if (!inv) throw ApiError.notFound('Invoice');
  await assertCanViewProject(companyId, access.userId, access.role, inv.projectId);
  if (inv.status === 'PAID') throw ApiError.conflict('Cannot edit a paid invoice');

  // C3: SENT/OVERDUE RA invoices are frozen — certified/retention/lines must not drift.
  const invoiceTypeExisting = inv.invoiceType ?? 'STANDARD';
  if (
    invoiceTypeExisting === 'RUNNING_ACCOUNT' &&
    (inv.status === 'SENT' || inv.status === 'OVERDUE')
  ) {
    const touchesFrozen =
      input.lineItems !== undefined ||
      input.gstRate !== undefined ||
      input.discountPct !== undefined ||
      input.discountAmount !== undefined ||
      input.tdsEnabled !== undefined ||
      input.tdsRate !== undefined ||
      input.clientName !== undefined ||
      input.clientGstin !== undefined ||
      input.clientState !== undefined ||
      input.invoiceDate !== undefined ||
      input.dueDate !== undefined;
    if (touchesFrozen) {
      throw ApiError.conflict(
        'Sent RA invoices are frozen. Create a new RA bill for corrections.',
      );
    }
  }

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): validate optional resource links.
  if (input.lineItems) {
    const linkedResourceIds = input.lineItems.map((li) => li.resourceId).filter((id): id is string => !!id);
    if (linkedResourceIds.length > 0) {
      const found = await prisma.resource.count({
        where: { id: { in: linkedResourceIds }, companyId },
      });
      if (found !== linkedResourceIds.length) {
        throw ApiError.badRequest('One or more line items reference an item outside this company\'s catalog.');
      }
    }
    input = {
      ...input,
      lineItems: await enrichInvoiceLinesFromCatalog(companyId, input.lineItems),
    };
  }

  const companyState = await getCompanyState(companyId);
  const gstRate = input.gstRate ?? Number(inv.gstRate);
  const tdsEnabled = input.tdsEnabled ?? Number(inv.tdsAmount) > 0;
  const tdsRate = input.tdsRate ?? Number(inv.tdsRate);

  // FIX (FIN-H3): Default clientState to the stored invoice state, then the
  // company state, so intra-state invoices keep CGST/SGST across edits.
  const clientState = input.clientState ?? inv.clientState ?? undefined;

  const invoiceType = inv.invoiceType ?? 'STANDARD';
  if (invoiceType === 'RUNNING_ACCOUNT' && input.lineItems) {
    await assertRaLinesWithinBillable(companyId, inv.projectId, input.lineItems, id);
  }
  const retentionPct = Number(inv.retentionPct);

  let subtotal = Number(inv.subtotal);
  let lineItemsData: Record<string, unknown> | undefined;
  let lineSum = subtotal;

  if (input.lineItems) {
    if (invoiceType === 'RUNNING_ACCOUNT') {
      const raBoqIds = [
        ...new Set(
          input.lineItems.map((li) => li.boqItemId).filter((bid): bid is string => Boolean(bid)),
        ),
      ];
      const raBilledByBoq = await getRaBilledQtyByBoq(companyId, inv.projectId, raBoqIds, id);
      const lineAmounts = input.lineItems.map((li) => {
        const currentQty = li.currentQty ?? li.quantity;
        const priorBilled = li.boqItemId ? (raBilledByBoq.get(li.boqItemId) ?? 0) : 0;
        const cumulativeQty = li.cumulativeQty ?? priorBilled + currentQty;
        const amount = lineAmount(currentQty, li.rate);
        return {
          ...li,
          quantity: currentQty,
          currentQty,
          previousQty: li.previousQty ?? priorBilled,
          cumulativeQty,
          certifiedAmount: amount,
          amount,
        };
      });
      lineSum = sumAmounts(lineAmounts.map((li) => li.amount));
      subtotal = lineSum;
      lineItemsData = {
        deleteMany: {},
        create: lineAmounts.map((li) => ({
          boqItemId: li.boqItemId,
          resourceId: li.resourceId,
          description: li.description,
          quantity: li.quantity,
          unit: li.unit,
          rate: li.rate,
          amount: li.amount,
          gstRate: li.gstRate,
          hsnSacCode: li.hsnSacCode,
          previousQty: li.previousQty ?? 0,
          currentQty: li.currentQty ?? li.quantity,
          cumulativeQty: li.cumulativeQty ?? li.quantity,
          certifiedAmount: li.certifiedAmount ?? li.amount,
        })),
      };
    } else {
      const lineAmounts = input.lineItems.map((li) => ({
        ...li,
        amount: lineAmount(li.quantity, li.rate),
      }));
      lineSum = sumAmounts(lineAmounts.map((li) => li.amount));
      subtotal = lineSum;
      lineItemsData = {
        deleteMany: {},
        create: lineAmounts.map((li) => ({
          boqItemId: li.boqItemId,
          resourceId: li.resourceId,
          description: li.description,
          quantity: li.quantity,
          unit: li.unit,
          rate: li.rate,
          amount: li.amount,
          gstRate: li.gstRate,
          hsnSacCode: li.hsnSacCode,
        })),
      };
    }
  }

  const sheetDiscount = resolveSheetDiscount(
    lineSum,
    input.discountPct !== undefined ? input.discountPct : Number(inv.discountPct),
    input.discountAmount !== undefined ? input.discountAmount : Number(inv.discountAmount),
  );
  const currentCertifiedTotal = sheetDiscount.taxable;

  // Prefer live line rates when lines are being rewritten; else stored lines.
  let gstLines: Array<{ amount: number; gstRate?: number | null }>;
  if (input.lineItems) {
    gstLines = input.lineItems.map((li) => ({
      amount: lineAmount(
        invoiceType === 'RUNNING_ACCOUNT' ? (li.currentQty ?? li.quantity) : li.quantity,
        li.rate,
      ),
      gstRate: li.gstRate,
    }));
  } else {
    const existingLines = await prisma.invoiceLineItem.findMany({
      where: { invoiceId: id },
      select: { amount: true, gstRate: true },
    });
    gstLines = existingLines.map((li) => ({
      amount: Number(li.amount),
      gstRate: Number(li.gstRate),
    }));
  }

  const taxMode =
    input.taxMode === 'NON_GST' || input.taxMode === 'GST'
      ? input.taxMode
      : ((inv as { taxMode?: string }).taxMode === 'NON_GST' ? 'NON_GST' : 'GST');
  const cgstRateIn =
    input.cgstRate !== undefined
      ? input.cgstRate
      : (inv as { cgstRate?: Decimal | null }).cgstRate == null
        ? null
        : Number((inv as { cgstRate?: Decimal | null }).cgstRate);
  const sgstRateIn =
    input.sgstRate !== undefined
      ? input.sgstRate
      : (inv as { sgstRate?: Decimal | null }).sgstRate == null
        ? null
        : Number((inv as { sgstRate?: Decimal | null }).sgstRate);

  const gst = calculateGstAcrossLines({
    lines:
      taxMode === 'NON_GST'
        ? gstLines.map((l) => ({ ...l, gstRate: 0 }))
        : gstLines,
    taxable: currentCertifiedTotal,
    headerGstRate: taxMode === 'NON_GST' ? 0 : gstRate,
    tdsEnabled,
    tdsRate,
    companyState,
    clientState,
    taxMode,
    cgstRate: taxMode === 'NON_GST' ? null : cgstRateIn,
    sgstRate: taxMode === 'NON_GST' ? null : sgstRateIn,
  });

  // FIX (NR-5): Recompute retention for ALL invoice types, not just
  // RUNNING_ACCOUNT. Previously editing a STANDARD invoice that had retention
  // wrote retentionAmount: 0 and inflated total.
  const retentionAmount = round2((currentCertifiedTotal * retentionPct) / 100);
  let cumulativeCertifiedTotal = Number(inv.cumulativeCertifiedTotal);
  if (invoiceType === 'RUNNING_ACCOUNT') {
    const previousCertifiedTotal = Number(inv.previousCertifiedTotal);
    cumulativeCertifiedTotal = round2(previousCertifiedTotal + currentCertifiedTotal);
  }
  const total = round2(gst.netPayable - retentionAmount);

  return prisma.invoice.update({
    where: { id },
    data: {
      clientName: input.clientName,
      clientGstin: input.clientGstin,
      // FIX (FIN-H3): Persist the resolved clientState so it survives edits.
      clientState,
      // INVENTORY_UX_POLISH (D6): optional buyer contact details (null clears).
      clientAddress: input.clientAddress ?? null,
      clientPhone: input.clientPhone ?? null,
      invoiceDate: input.invoiceDate,
      dueDate: input.dueDate,
      taxMode,
      gstRate: gst.effectiveGstRate,
      cgstRate: gst.cgstRate,
      sgstRate: gst.sgstRate,
      tdsRate: tdsEnabled ? tdsRate : 0,
      subtotal,
      discountPct: sheetDiscount.discountPct,
      discountAmount: sheetDiscount.discountAmount,
      gstAmount: gst.gstAmount,
      cgstAmount: gst.cgstAmount,
      sgstAmount: gst.sgstAmount,
      igstAmount: gst.igstAmount,
      tdsAmount: gst.tdsAmount,
      total,
      retentionPct,
      retentionAmount,
      currentCertifiedTotal,
      cumulativeCertifiedTotal,
      notes: input.notes,
      lineItems: lineItemsData,
    },
    include: {
      project: { select: { id: true, name: true } },
      lineItems: true,
    },
  });
}

export async function sendInvoice(companyId: string, id: string, access: ProjectAccessCtx) {
  const inv = await prisma.invoice.findFirst({
    where: { id, companyId },
    include: { lineItems: true },
  });
  if (!inv) throw ApiError.notFound('Invoice');
  await assertCanViewProject(companyId, access.userId, access.role, inv.projectId);
  if (inv.status === 'PAID') throw ApiError.conflict('Invoice already paid');

  if (inv.invoiceType === 'RUNNING_ACCOUNT') {
    await assertRaLinesWithinBillable(
      companyId,
      inv.projectId,
      inv.lineItems.map((li) => ({
        boqItemId: li.boqItemId ?? undefined,
        currentQty: li.currentQty != null ? Number(li.currentQty) : undefined,
        quantity: Number(li.quantity),
        cumulativeQty: li.cumulativeQty != null ? Number(li.cumulativeQty) : undefined,
      })),
      id,
    );
  }

  const linkedCustomerId =
    inv.customerId ?? (await resolveCustomerIdByName(companyId, inv.clientName));

  const updated = await prisma.invoice.update({
    where: { id },
    data: {
      status: 'SENT',
      ...(linkedCustomerId && !inv.customerId ? { customerId: linkedCustomerId } : {}),
    },
    include: {
      project: { select: { id: true, name: true } },
      lineItems: true,
    },
  });
  return serialize(updated);
}

/**
 * Inventory-only: auto-create a DRAFT sales invoice when stock is issued (OUT).
 * Amount = qty × (unitPrice override or catalog rate); GST when company has GSTIN.
 *
 * INVENTORY_UX_POLISH (D9): `lines[]` may contain multiple materials - the draft
 * gets one line item per issued material, still one invoice per issue request.
 * Idempotent on the first line's stockMovementId.
 */
export async function createDraftInvoiceFromStockIssue(opts: {
  companyId: string;
  projectId: string;
  lines: Array<{
    stockMovementId: string;
    resourceId: string;
    quantity: number;
    /** Transaction unit (may differ from catalog base when multi-unit is on). */
    unit?: string | null;
    unitPrice?: number | null;
  }>;
  customerName?: string | null;
  // INVENTORY_UX_POLISH (D6): optional buyer contact captured on the Issue screen.
  customerPhone?: string | null;
  customerAddress?: string | null;
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 2.5): optional party-master link.
  customerId?: string | null;
  notes?: string | null;
  /** GST tax invoice vs Bill of Supply. Default GST when company has GSTIN. */
  taxMode?: 'GST' | 'NON_GST' | null;
  cgstRate?: number | null;
  sgstRate?: number | null;
}) {
  const company = await prisma.company.findFirst({
    where: { id: opts.companyId },
    select: { subscriptionPlan: true, gstin: true, state: true },
  });
  if (!company || company.subscriptionPlan !== 'INVENTORY') return null;
  if (opts.lines.length === 0) return null;

  const firstMovementId = opts.lines[0].stockMovementId;
  const existing = await prisma.invoice.findFirst({
    where: { stockMovementId: firstMovementId },
    include: {
      project: { select: { id: true, name: true } },
      lineItems: true,
    },
  });
  if (existing) {
    if (!existing.salesOrderId && existing.stockMovementId) {
      await linkSalesOrderForStockIssueInvoice(existing);
    }
    return serialize(existing);
  }

  const resources = await prisma.resource.findMany({
    where: { id: { in: opts.lines.map((l) => l.resourceId) }, companyId: opts.companyId },
    select: { id: true, name: true, unit: true, rate: true, gstRate: true, hsnSacCode: true },
  });
  const resourceById = new Map(resources.map((r) => [r.id, r]));

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 9.1): customer price-list override as
  // the fallback for lines without an explicit selling price.
  const customerRateById = await resolveEffectiveRates(
    opts.companyId,
    opts.customerId ?? null,
    opts.lines.filter((l) => l.unitPrice == null).map((l) => l.resourceId),
  );

  const hasGst = !!company.gstin;
  const taxMode: 'GST' | 'NON_GST' =
    opts.taxMode === 'NON_GST' || opts.taxMode === 'GST'
      ? opts.taxMode
      : hasGst
        ? 'GST'
        : 'NON_GST';
  const headerSplit =
    taxMode === 'GST'
      ? resolveCgstSgstRates(
          // Prefer first resource rate as default header; overrides still apply.
          Number(resourceById.get(opts.lines[0]!.resourceId)?.gstRate) || 18,
          opts.cgstRate,
          opts.sgstRate,
        )
      : { cgstRate: 0, sgstRate: 0, gstRate: 0 };
  const lineItemsData: Array<{
    description: string;
    quantity: number;
    unit: string;
    rate: number;
    amount: number;
    gstRate: number;
    hsnSacCode: string | null;
    // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): catalog link on draft-issue invoices.
    resourceId: string;
  }> = [];
  let subtotal = 0;
  let gstAmount = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  for (const line of opts.lines) {
    const resource = resourceById.get(line.resourceId);
    if (!resource) throw ApiError.notFound('Resource');

    const rate =
      line.unitPrice != null && Number.isFinite(line.unitPrice)
        ? Number(line.unitPrice)
        : (customerRateById.get(line.resourceId) ?? Number(resource.rate)) || 0;
    const lineGstRate =
      taxMode === 'NON_GST' ? 0 : hasGst ? (Number(resource.gstRate) || 18) : 0;
    const amount = lineAmount(line.quantity, rate);
    const gst = calculateGST({
      subtotal: amount,
      gstRate: lineGstRate,
      tdsEnabled: false,
      tdsRate: 0,
      companyState: company.state,
      clientState: company.state,
      taxMode,
      cgstRate: taxMode === 'GST' ? headerSplit.cgstRate : null,
      sgstRate: taxMode === 'GST' ? headerSplit.sgstRate : null,
    });

    subtotal += amount;
    gstAmount += gst.gstAmount;
    cgstAmount += gst.cgstAmount;
    sgstAmount += gst.sgstAmount;
    igstAmount += gst.igstAmount;

    lineItemsData.push({
      description: resource.name,
      quantity: line.quantity,
      // Keep the sell/issue unit on the invoice (not always catalog base).
      unit: (line.unit?.trim() || resource.unit),
      rate,
      amount,
      gstRate: lineGstRate,
      hsnSacCode: resource.hsnSacCode ?? null,
      resourceId: line.resourceId,
    });
  }

  const total = subtotal + gstAmount;
  const invoiceNumber = await nextSequentialNumber(
    opts.companyId,
    invoiceCounterType(taxMode),
  );
  const today = parseDateOnlyToDate(todayDateOnly());
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 2.5): optional party-master link on the
  // issue path - the draft invoice records customerId and copies party contact.
  let customerId = opts.customerId ?? null;
  let clientName = (opts.customerName ?? '').trim() || 'Walk-in customer';
  let clientPhone = opts.customerPhone;
  let clientAddress = opts.customerAddress;
  if (customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: customerId, companyId: opts.companyId },
      select: { name: true, phone: true, billingAddress: true },
    });
    if (!customer) throw ApiError.notFound('Customer not found');
    clientName = clientName === 'Walk-in customer' ? customer.name : clientName;
    clientPhone = clientPhone || customer.phone;
    clientAddress = clientAddress || customer.billingAddress;
  }
  const noteParts = [
    'AUTO_STOCK_ISSUE',
    opts.notes?.trim() ? opts.notes.trim() : null,
  ].filter(Boolean);

  const inv = await prisma.invoice.create({
    data: {
      projectId: opts.projectId,
      companyId: opts.companyId,
      ...(customerId ? { customerId } : {}),
      invoiceNumber,
      clientName,
      clientState: company.state ?? null,
      // INVENTORY_UX_POLISH (D6): pass through optional buyer contact.
      clientPhone: clientPhone?.trim() ? clientPhone.trim() : null,
      clientAddress: clientAddress?.trim() ? clientAddress.trim() : null,
      invoiceDate: today,
      dueDate: today,
      status: 'DRAFT',
      invoiceType: 'STANDARD',
      taxMode,
      subtotal: round2(subtotal),
      gstRate: taxMode === 'NON_GST' ? 0 : (lineItemsData[0]?.gstRate ?? 0),
      gstAmount: round2(gstAmount),
      cgstAmount: round2(cgstAmount),
      sgstAmount: round2(sgstAmount),
      igstAmount: round2(igstAmount),
      cgstRate: taxMode === 'GST' ? headerSplit.cgstRate : null,
      sgstRate: taxMode === 'GST' ? headerSplit.sgstRate : null,
      tdsRate: 0,
      tdsAmount: 0,
      total: round2(total),
      paidAmount: 0,
      notes: noteParts.join(' · '),
      stockMovementId: firstMovementId,
      lineItems: {
        create: lineItemsData,
      },
    },
    include: {
      project: { select: { id: true, name: true } },
      lineItems: true,
    },
  });

  await linkSalesOrderForStockIssueInvoice(inv);
  const withSo = await prisma.invoice.findFirst({
    where: { id: inv.id },
    include: {
      project: { select: { id: true, name: true } },
      lineItems: true,
    },
  });
  return serialize(withSo ?? inv);
}

export type CheckoutMailroomInvoiceLine = {
  resourceId: string;
  salesOrderLineId?: string | null;
  quantity: number;
  unit?: string | null;
  unitPrice?: number | null;
};

const MAILROOM_INVOICE_QTY_EPS = 0.0001;

/**
 * Enterprise checkout confirm: draft sales invoice linked to a CONFIRMED SO,
 * stock movement attached later on mailroom dispatch.
 */
export async function createDraftInvoiceForCheckoutMailroom(
  tx: Prisma.TransactionClient,
  opts: {
    companyId: string;
    projectId: string;
    salesOrderId: string;
    lines: CheckoutMailroomInvoiceLine[];
    customerName?: string | null;
    customerPhone?: string | null;
    customerAddress?: string | null;
    customerId?: string | null;
    notes?: string | null;
    taxMode?: 'GST' | 'NON_GST' | null;
    cgstRate?: number | null;
    sgstRate?: number | null;
  },
): Promise<string> {
  const company = await tx.company.findFirst({
    where: { id: opts.companyId },
    select: { subscriptionPlan: true, gstin: true, state: true },
  });
  if (!company || company.subscriptionPlan !== 'INVENTORY') {
    throw ApiError.forbidden('Checkout mailroom is only available on inventory workspaces.');
  }
  if (opts.lines.length === 0) throw ApiError.badRequest('At least one line is required');

  const resources = await tx.resource.findMany({
    where: { id: { in: opts.lines.map((l) => l.resourceId) }, companyId: opts.companyId },
    select: { id: true, name: true, unit: true, rate: true, gstRate: true, hsnSacCode: true },
  });
  const resourceById = new Map(resources.map((r) => [r.id, r]));

  const customerRateById = await resolveEffectiveRates(
    opts.companyId,
    opts.customerId ?? null,
    opts.lines.filter((l) => l.unitPrice == null).map((l) => l.resourceId),
  );

  const hasGst = !!company.gstin;
  const taxMode: 'GST' | 'NON_GST' =
    opts.taxMode === 'NON_GST' || opts.taxMode === 'GST'
      ? opts.taxMode
      : hasGst
        ? 'GST'
        : 'NON_GST';
  const headerSplit =
    taxMode === 'GST'
      ? resolveCgstSgstRates(
          Number(resourceById.get(opts.lines[0]!.resourceId)?.gstRate) || 18,
          opts.cgstRate,
          opts.sgstRate,
        )
      : { cgstRate: 0, sgstRate: 0, gstRate: 0 };

  let subtotal = 0;
  let gstAmount = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;
  const lineItemsData: Array<{
    description: string;
    quantity: number;
    unit: string;
    rate: number;
    amount: number;
    gstRate: number;
    hsnSacCode: string | null;
    resourceId: string;
    salesOrderLineId?: string;
  }> = [];

  for (const line of opts.lines) {
    const resource = resourceById.get(line.resourceId);
    if (!resource) throw ApiError.notFound('Resource');
    const rate =
      line.unitPrice != null && Number.isFinite(line.unitPrice)
        ? Number(line.unitPrice)
        : (customerRateById.get(line.resourceId) ?? Number(resource.rate)) || 0;
    const lineGstRate =
      taxMode === 'NON_GST' ? 0 : hasGst ? (Number(resource.gstRate) || 18) : 0;
    const amount = lineAmount(line.quantity, rate);
    const gst = calculateGST({
      subtotal: amount,
      gstRate: lineGstRate,
      tdsEnabled: false,
      tdsRate: 0,
      companyState: company.state,
      clientState: company.state,
      taxMode,
      cgstRate: taxMode === 'GST' ? headerSplit.cgstRate : null,
      sgstRate: taxMode === 'GST' ? headerSplit.sgstRate : null,
    });
    subtotal += amount;
    gstAmount += gst.gstAmount;
    cgstAmount += gst.cgstAmount;
    sgstAmount += gst.sgstAmount;
    igstAmount += gst.igstAmount;
    lineItemsData.push({
      description: resource.name,
      quantity: line.quantity,
      unit: line.unit?.trim() || resource.unit,
      rate,
      amount,
      gstRate: lineGstRate,
      hsnSacCode: resource.hsnSacCode ?? null,
      resourceId: line.resourceId,
      ...(line.salesOrderLineId ? { salesOrderLineId: line.salesOrderLineId } : {}),
    });
  }

  const total = subtotal + gstAmount;
  const invoiceNumber = await nextSequentialNumberTx(tx, opts.companyId, invoiceCounterType(taxMode));
  const today = parseDateOnlyToDate(todayDateOnly());
  let customerId = opts.customerId ?? null;
  let clientName = (opts.customerName ?? '').trim() || 'Walk-in customer';
  let clientPhone = opts.customerPhone;
  let clientAddress = opts.customerAddress;
  if (customerId) {
    const customer = await tx.customer.findFirst({
      where: { id: customerId, companyId: opts.companyId },
      select: { name: true, phone: true, billingAddress: true },
    });
    if (!customer) throw ApiError.notFound('Customer not found');
    clientName = clientName === 'Walk-in customer' ? customer.name : clientName;
    clientPhone = clientPhone || customer.phone;
    clientAddress = clientAddress || customer.billingAddress;
  }
  const noteParts = [
    CHECKOUT_MAILROOM_NOTES_MARKER,
    opts.notes?.trim() ? opts.notes.trim() : null,
  ].filter(Boolean);

  const inv = await tx.invoice.create({
    data: {
      projectId: opts.projectId,
      companyId: opts.companyId,
      salesOrderId: opts.salesOrderId,
      ...(customerId ? { customerId } : {}),
      invoiceNumber,
      clientName,
      clientState: company.state ?? null,
      clientPhone: clientPhone?.trim() ? clientPhone.trim() : null,
      clientAddress: clientAddress?.trim() ? clientAddress.trim() : null,
      invoiceDate: today,
      dueDate: today,
      status: 'DRAFT',
      invoiceType: 'STANDARD',
      taxMode,
      subtotal: round2(subtotal),
      gstRate: taxMode === 'NON_GST' ? 0 : (lineItemsData[0]?.gstRate ?? 0),
      gstAmount: round2(gstAmount),
      cgstAmount: round2(cgstAmount),
      sgstAmount: round2(sgstAmount),
      igstAmount: round2(igstAmount),
      cgstRate: taxMode === 'GST' ? headerSplit.cgstRate : null,
      sgstRate: taxMode === 'GST' ? headerSplit.sgstRate : null,
      tdsRate: 0,
      tdsAmount: 0,
      total: round2(total),
      paidAmount: 0,
      notes: noteParts.join(' · '),
      stockMovementId: null,
      lineItems: {
        create: lineItemsData.map((li) => ({
          description: li.description,
          quantity: li.quantity,
          unit: li.unit,
          rate: li.rate,
          amount: li.amount,
          gstRate: li.gstRate,
          hsnSacCode: li.hsnSacCode,
          resourceId: li.resourceId,
          ...(li.salesOrderLineId ? { salesOrderLineId: li.salesOrderLineId } : {}),
        })),
      },
    },
    select: { id: true },
  });
  return inv.id;
}

/**
 * After mailroom / checkout dispatch: bill only cumulative shipped qty on the SO-linked
 * draft invoice and mark that amount as collected (paidAmount = invoice total).
 */
export async function syncMailroomQueueInvoiceToDispatch(
  tx: Prisma.TransactionClient,
  companyId: string,
  salesOrderId: string,
): Promise<void> {
  const inv = await tx.invoice.findFirst({
    where: {
      companyId,
      salesOrderId,
      notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER },
      status: { in: ['DRAFT', 'SENT', 'OVERDUE'] },
    },
    include: { lineItems: true },
  });
  if (!inv) return;

  const so = await tx.salesOrder.findFirst({
    where: { id: salesOrderId, companyId },
    include: { lines: true },
  });
  if (!so) return;

  const lineByResource = new Map(
    so.lines.filter((l) => l.resourceId).map((l) => [l.resourceId!, l] as const),
  );

  for (const li of inv.lineItems) {
    const sol = li.salesOrderLineId
      ? so.lines.find((l) => l.id === li.salesOrderLineId)
      : li.resourceId
        ? lineByResource.get(li.resourceId)
        : undefined;
    if (!sol) continue;
    const ordered = Number(sol.quantity);
    const delivered = Math.min(ordered, Math.max(0, Number(sol.deliveredQty)));
    const rate = Number(li.rate);
    await tx.invoiceLineItem.update({
      where: { id: li.id },
      data: {
        quantity: delivered,
        amount: round2(delivered * rate),
        ...(li.salesOrderLineId ? {} : sol.id ? { salesOrderLineId: sol.id } : {}),
      },
    });
  }

  await recalculateDraftInvoiceTotals(tx, companyId, inv.id);
  const refreshed = await tx.invoice.findFirst({ where: { id: inv.id, companyId } });
  if (!refreshed) return;

  const total = Number(refreshed.total);
  const allLinesShipped = so.lines.every(
    (l) => Number(l.deliveredQty) >= Number(l.quantity) - MAILROOM_INVOICE_QTY_EPS,
  );
  const paidAmount = round2(total);

  await tx.invoice.update({
    where: { id: inv.id },
    data: {
      paidAmount,
      status:
        allLinesShipped && paidAmount > 0
          ? 'PAID'
          : paidAmount > 0 && refreshed.status === 'DRAFT'
            ? 'SENT'
            : refreshed.status,
    },
  });
}

/** After mailroom dispatch, tie checkout draft invoices to the first challan OUT movement. */
export async function attachCheckoutMailroomInvoiceMovements(
  tx: Prisma.TransactionClient,
  companyId: string,
  salesOrderId: string | null | undefined,
  deliveryChallanId: string,
): Promise<void> {
  if (!salesOrderId) return;
  const inv = await tx.invoice.findFirst({
    where: {
      companyId,
      salesOrderId,
      stockMovementId: null,
      notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER },
    },
    include: { lineItems: { select: { resourceId: true } } },
  });
  if (!inv) return;
  const resourceIds = inv.lineItems.map((l) => l.resourceId).filter(Boolean) as string[];
  if (resourceIds.length === 0) return;
  const movement = await tx.stockMovement.findFirst({
    where: {
      type: 'OUT',
      referenceType: 'DELIVERY_CHALLAN',
      referenceId: deliveryChallanId,
      resourceId: { in: resourceIds },
    },
    orderBy: { createdAt: 'asc' },
  });
  if (movement) {
    await tx.invoice.update({
      where: { id: inv.id },
      data: { stockMovementId: movement.id },
    });
  }
  await syncMailroomQueueInvoiceToDispatch(tx, companyId, salesOrderId);
}

type StockIssueInvoiceLine = {
  description: string;
  quantity: unknown;
  unit: string;
  rate: unknown;
  amount: unknown;
  gstRate: unknown;
  resourceId?: string | null;
};

/** Resolve catalog ids on issue invoices (older drafts may lack resourceId). */
async function resolveIssueInvoiceLines(
  inv: {
    companyId: string;
    stockMovementId?: string | null;
    lineItems: StockIssueInvoiceLine[];
  },
): Promise<Array<StockIssueInvoiceLine & { resourceId: string }>> {
  const complete = inv.lineItems.filter(
    (l): l is StockIssueInvoiceLine & { resourceId: string } => !!l.resourceId,
  );
  if (complete.length === inv.lineItems.length && complete.length > 0) return complete;

  const names = [...new Set(inv.lineItems.map((l) => l.description).filter(Boolean))];
  const resources = names.length
    ? await prisma.resource.findMany({
        where: { companyId: inv.companyId, name: { in: names } },
        select: { id: true, name: true },
      })
    : [];
  const byName = new Map(resources.map((r) => [r.name, r.id]));

  let firstMovementResourceId: string | null = null;
  if (inv.stockMovementId) {
    const sm = await prisma.stockMovement.findFirst({
      where: { id: inv.stockMovementId },
      select: { resourceId: true },
    });
    firstMovementResourceId = sm?.resourceId ?? null;
  }

  return inv.lineItems
    .map((l, i) => ({
      ...l,
      resourceId:
        l.resourceId ?? byName.get(l.description) ?? (i === 0 ? firstMovementResourceId : null) ?? null,
    }))
    .filter((l): l is StockIssueInvoiceLine & { resourceId: string } => !!l.resourceId);
}

/**
 * Counter / walk-in stock issue already moved stock and wrote a draft invoice.
 * Mirror it as an INVOICED sales order so it appears on the Sales tab
 * (without dispatching again).
 */
export async function linkSalesOrderForStockIssueInvoice(inv: {
  id: string;
  companyId: string;
  projectId: string;
  customerId?: string | null;
  clientName: string;
  subtotal: unknown;
  gstAmount: unknown;
  total: unknown;
  notes?: string | null;
  salesOrderId?: string | null;
  stockMovementId?: string | null;
  invoiceDate?: Date;
  lineItems: StockIssueInvoiceLine[];
}): Promise<string | null> {
  if (inv.salesOrderId || !inv.stockMovementId) return inv.salesOrderId ?? null;
  const lines = await resolveIssueInvoiceLines(inv);
  if (lines.length === 0) return null;
  try {
    const soNumber = await nextSequentialNumber(inv.companyId, 'so');
    const so = await prisma.$transaction(async (tx) => {
      const created = await tx.salesOrder.create({
        data: {
          companyId: inv.companyId,
          projectId: inv.projectId,
          soNumber,
          customerId: inv.customerId ?? null,
          customerName: inv.clientName || 'Walk-in customer',
          status: 'INVOICED',
          orderDate: inv.invoiceDate ?? businessDateFromInstant(),
          notes: ['AUTO_STOCK_ISSUE', 'Counter sale - stock already issued', inv.notes]
            .filter(Boolean)
            .join(' · '),
          subtotal: Number(inv.subtotal),
          gstAmount: Number(inv.gstAmount),
          total: Number(inv.total),
          lines: {
            create: lines.map((l) => ({
              resourceId: l.resourceId,
              itemName: l.description,
              unit: l.unit,
              quantity: Number(l.quantity),
              rate: Number(l.rate),
              amount: Number(l.amount),
              gstRate: Number(l.gstRate),
              deliveredQty: Number(l.quantity),
            })),
          },
        },
      });
      await tx.invoice.update({
        where: { id: inv.id },
        data: { salesOrderId: created.id },
      });
      return created;
    });
    return so.id;
  } catch (err) {
    logger.warn('Could not mirror stock-issue invoice as a sales order', {
      error: String(err),
      invoiceId: inv.id,
    });
    return null;
  }
}

/** Backfill sales orders for older stock-issue invoices (no SO yet). */
export async function backfillStockIssueSalesOrders(companyId: string, projectId: string): Promise<void> {
  const orphans = await prisma.invoice.findMany({
    where: {
      companyId,
      projectId,
      stockMovementId: { not: null },
      salesOrderId: null,
    },
    include: { lineItems: true },
    take: 200,
    orderBy: { invoiceDate: 'desc' },
  });
  for (const inv of orphans) {
    await linkSalesOrderForStockIssueInvoice(inv);
  }
}

/**
 * FIX (FIN-H2/NR-11): Reject DRAFT invoices, block overpayment, wrap in
 * transaction, forward-only status. The read + overpay check + write now all
 * happen INSIDE the transaction (NR-11: previously the read was outside, so two
 * concurrent payments both passed the check and the absolute paidAmount write
 * lost one). We use a guarded relative increment so only one concurrent payment
 * can apply; a 0-count means another payment won the race and we retry.
 */
export async function recordPayment(
  companyId: string,
  userId: string,
  id: string,
  input: RecordPaymentInput,
  access: ProjectAccessCtx,
): Promise<InvoicePaymentRecord> {
  const payAmount = round2(input.amount);
  const [existing, companyRow] = await Promise.all([
    prisma.invoice.findFirst({
      where: { id, companyId },
      select: { projectId: true, customerId: true, clientName: true },
    }),
    prisma.company.findFirst({
      where: { id: companyId },
      select: { subscriptionPlan: true },
    }),
  ]);
  if (!existing) throw ApiError.notFound('Invoice');
  await assertCanViewProject(companyId, access.userId, access.role, existing.projectId);

  const linkedCustomerId = existing.customerId
    ?? (await resolveCustomerIdByName(companyId, existing.clientName));
  const inventoryTenant = companyRow?.subscriptionPlan === 'INVENTORY';

  const paid = await prisma.$transaction(async (tx) => {
    // NR-11: Read inside the transaction so the overpay guard is race-safe.
    const inv = await tx.invoice.findFirst({ where: { id, companyId } });
    if (!inv) throw ApiError.notFound('Invoice');

    // FIX (FIN-H2): Reject DRAFT invoices.
    if (inv.status === 'DRAFT') {
      throw ApiError.badRequest('Cannot record a payment on a DRAFT invoice');
    }

    const currentPaid = Number(inv.paidAmount);
    const total = Number(inv.total);
    const expectedPaidAfter = round2(currentPaid + payAmount);

    // FIX (FIN-H2): Block overpayment.
    if (expectedPaidAfter > total) {
      throw ApiError.badRequest(
        `Payment of Rs ${payAmount} would exceed the invoice total of Rs ${total}. ` +
          `Already paid: Rs ${currentPaid}.`,
      );
    }

    // NR-11: Guarded relative increment - only applies if paidAmount is still
    // the value we read. count === 0 means a concurrent payment changed it; we
    // throw a conflict so the caller can retry rather than silently overwriting.
    const isFullyPaid = expectedPaidAfter >= total;
    // Forward-only status: never regress PAID → SENT; never go OVERDUE → SENT on
    // partial payment (NR-11: previously OVERDUE→SENT regressed on partial pay).
    const nextStatus = isFullyPaid ? 'PAID' : inv.status === 'PAID' ? 'PAID' : inv.status;

    const result = await tx.invoice.updateMany({
      where: { id, paidAmount: inv.paidAmount },
      data: {
        paidAmount: { increment: payAmount },
        status: nextStatus,
      },
    });

    if (result.count === 0) {
      throw ApiError.conflict(
        'This invoice was modified by another payment. Please retry.',
      );
    }

    const paymentEntryDate = businessDateFromInstant(input.paymentDate);
    await tx.journalEntry.create({
      data: {
        companyId,
        projectId: inv.projectId,
        entryDate: paymentEntryDate,
        description: `Payment received for invoice ${inv.invoiceNumber}`,
        reference: input.reference ?? inv.invoiceNumber,
        debitAccount: 'Bank/Cash',
        creditAccount: 'Accounts Receivable',
        amount: payAmount,
        createdBy: userId,
      },
    });

    const cashBook = await postAutoInventoryCashBook(tx, {
      companyId,
      recordedBy: userId,
      entryDate: paymentEntryDate,
      direction: 'IN',
      entryType: 'SALE_COLLECTION',
      method: input.method ?? 'BANK',
      amount: payAmount,
      description: `Collection for invoice ${inv.invoiceNumber}`,
      reference: input.reference ?? inv.invoiceNumber,
      invoiceId: inv.id,
      customerId: linkedCustomerId ?? inv.customerId,
      inventoryTenant,
    });

    if (linkedCustomerId && !inv.customerId) {
      await tx.invoice.update({
        where: { id },
        data: { customerId: linkedCustomerId },
      });
    }

    return {
      result: {
        id: inv.id,
        projectId: inv.projectId,
        status: nextStatus as InvoicePaymentRecord['status'],
        paidAmount: expectedPaidAfter,
        customerId: linkedCustomerId ?? inv.customerId,
      },
      cashBook,
    };
  });
  if (paid.cashBook) {
    void auditAutoCashBookPost(companyId, userId, paid.cashBook);
  }
  return paid.result;
}

export async function deleteInvoice(companyId: string, id: string, access: ProjectAccessCtx) {
  const inv = await prisma.invoice.findFirst({ where: { id, companyId } });
  if (!inv) throw ApiError.notFound('Invoice');
  await assertCanViewProject(companyId, access.userId, access.role, inv.projectId);
  if (inv.status !== 'DRAFT') {
    throw ApiError.conflict('Only DRAFT invoices can be deleted');
  }
  return prisma.invoice.delete({ where: { id } });
}