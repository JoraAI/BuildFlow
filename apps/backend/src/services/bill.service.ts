/**
 * BuildFlow - Bill (vendor invoice) service.
 */
import { Decimal } from '@prisma/client/runtime/library';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { invalidateCache, cacheKeys } from '../utils/cache';
import { round2, netTotal } from './gst.service';
import { nextSequentialNumber } from '../lib/id-generator';
import type {
  CreateBillInput,
  CreateBillLineInput,
  UpdateBillInput,
  RecordPaymentInput,
  Role,
} from '@buildflow/shared';
import { businessDateFromInstant } from '@buildflow/shared';
import {
  assertCanViewProject,
  getAccessibleProjectIds,
} from '../middleware/project-access.middleware';

export type ProjectAccessCtx = { userId: string; role: Role };

function toNum(d: Decimal | null | undefined): number {
  return d ? Number(d) : 0;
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

async function invalidateBillSummaryCache(companyId: string, projectId: string) {
  await invalidateCache(cacheKeys.projectSummary(companyId, projectId), cacheKeys.dashboard(companyId));
}

function serializeBill(b: {
  id: string;
  projectId: string;
  billNumber: string;
  vendorName: string;
  vendorGstin: string | null;
  billDate: Date;
  dueDate: Date | null;
  status: string;
  subtotal: Decimal;
  gstAmount: Decimal;
  tdsRate: Decimal;
  tdsAmount: Decimal;
  total: Decimal;
  category: string;
  attachmentUrl: string | null;
  paidAmount: Decimal;
  paidAt: Date | null;
  retentionAmount: Decimal;
  advanceRecoveryAmount: Decimal;
  workOrderId: string | null;
  measurementId: string | null;
  purchaseOrderId: string | null;
  goodsReceiptId?: string | null;
  isRetentionRelease: boolean;
  billSnapshot?: Prisma.JsonValue | null;
  project?: { id: string; name: string };
}) {
  const snapshotLines = extractBillSnapshotLines(b.billSnapshot);
  const snapshotNotes = extractBillSnapshotNotes(b.billSnapshot);
  return {
    id: b.id,
    projectId: b.projectId,
    billNumber: b.billNumber,
    vendorName: b.vendorName,
    vendorGstin: b.vendorGstin,
    billDate: b.billDate,
    dueDate: b.dueDate,
    status: b.status,
    subtotal: toNum(b.subtotal),
    gstAmount: toNum(b.gstAmount),
    tdsRate: toNum(b.tdsRate),
    tdsAmount: toNum(b.tdsAmount),
    total: toNum(b.total),
    category: b.category,
    attachmentUrl: b.attachmentUrl,
    paidAmount: toNum(b.paidAmount),
    paidAt: b.paidAt,
    retentionAmount: toNum(b.retentionAmount),
    advanceRecoveryAmount: toNum(b.advanceRecoveryAmount),
    workOrderId: b.workOrderId,
    measurementId: b.measurementId,
    purchaseOrderId: b.purchaseOrderId,
    goodsReceiptId: b.goodsReceiptId ?? null,
    isRetentionRelease: b.isRetentionRelease,
    ...(snapshotLines.length > 0 ? { lines: snapshotLines } : {}),
    ...(snapshotNotes ? { notes: snapshotNotes } : {}),
    ...(b.project ? { project: b.project } : {}),
  };
}

function extractBillSnapshotNotes(snapshot: Prisma.JsonValue | null | undefined): string | null {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  const notes = (snapshot as Prisma.JsonObject).notes;
  return typeof notes === 'string' && notes.trim() ? notes : null;
}

export type BillSnapshotLine = {
  resourceId?: string;
  description: string;
  hsnSacCode: string | null;
  gstRate: number;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
};

function extractBillSnapshotLines(snapshot: Prisma.JsonValue | null | undefined): BillSnapshotLine[] {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return [];
  const raw = (snapshot as Prisma.JsonObject).lines;
  if (!Array.isArray(raw)) return [];
  const out: BillSnapshotLine[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    const description =
      (typeof r.description === 'string' && r.description) ||
      (typeof r.name === 'string' && r.name) ||
      'Item';
    const hsn =
      (typeof r.hsnSacCode === 'string' && r.hsnSacCode) ||
      (typeof r.hsn === 'string' && r.hsn) ||
      null;
    const resourceId =
      (typeof r.resourceId === 'string' && r.resourceId) ||
      (typeof r.matchedResourceId === 'string' && r.matchedResourceId) ||
      undefined;
    out.push({
      ...(resourceId ? { resourceId } : {}),
      description,
      hsnSacCode: hsn,
      gstRate: Number(r.gstRate) || 0,
      quantity: Number(r.quantity) || 0,
      unit: typeof r.unit === 'string' ? r.unit : '',
      rate: Number(r.rate) || 0,
      amount: Number(r.amount) || 0,
    });
  }
  return out;
}

export type BillListItem = ReturnType<typeof serializeBill>;

export async function listBillsPaginated(
  companyId: string,
  access: ProjectAccessCtx,
  opts: { projectId?: string; status?: string; search?: string; page: number; limit: number },
): Promise<{ rows: BillListItem[]; total: number; page: number; limit: number }> {
  const where: Record<string, unknown> = { companyId };
  if ((await applyProjectListScope(companyId, access, where, opts.projectId)) === 'empty') {
    return { rows: [], total: 0, page: opts.page, limit: opts.limit };
  }
  if (opts.status) where.status = opts.status;
  const search = opts.search?.trim();
  if (search) {
    where.OR = [
      { billNumber: { contains: search, mode: 'insensitive' } },
      { vendorName: { contains: search, mode: 'insensitive' } },
    ];
  }
  const page = Math.max(1, opts.page);
  const limit = Math.min(100, Math.max(1, opts.limit));
  const [bills, total] = await Promise.all([
    prisma.bill.findMany({
      where,
      orderBy: { billDate: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: { project: { select: { id: true, name: true } } },
    }),
    prisma.bill.count({ where }),
  ]);
  return { rows: bills.map(serializeBill), total, page, limit };
}

export async function listBills(
  companyId: string,
  access: ProjectAccessCtx,
  projectId?: string,
  status?: string,
): Promise<BillListItem[]> {
  const where: Record<string, unknown> = { companyId };
  if ((await applyProjectListScope(companyId, access, where, projectId)) === 'empty') {
    return [];
  }
  if (status) where.status = status;

  const bills = await prisma.bill.findMany({
    where,
    orderBy: { billDate: 'desc' },
    include: { project: { select: { id: true, name: true } } },
  });
  return bills.map(serializeBill);
}

export async function getBill(companyId: string, id: string, access: ProjectAccessCtx) {
  const bill = await prisma.bill.findFirst({
    where: { id, companyId },
    include: { project: { select: { id: true, name: true } } },
  });
  if (!bill) throw ApiError.notFound('Bill');
  await assertCanViewProject(companyId, access.userId, access.role, bill.projectId);
  return serializeBill(bill);
}

/** Exported for PDF rendering of GRN/AI bill line snapshots. */
export { extractBillSnapshotLines };

/**
 * Build a JSON snapshot of the linked entities (PO / WO / measurement) at bill
 * creation time, so the bill's basis is preserved even if those records change
 * later. Stored on `Bill.billSnapshot`.
 */
async function buildBillSnapshot(opts: {
  purchaseOrderId?: string | null;
  workOrderId?: string | null;
  measurementId?: string | null;
}): Promise<Prisma.JsonObject | null> {
  if (!opts.purchaseOrderId && !opts.workOrderId && !opts.measurementId) return null;

  const snapshot: Prisma.JsonObject = { capturedAt: new Date().toISOString() };

  if (opts.purchaseOrderId) {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id: opts.purchaseOrderId },
      select: { poNumber: true, vendorName: true, totalAmount: true, status: true },
    });
    if (po) {
      snapshot.purchaseOrder = {
        poNumber: po.poNumber,
        vendorName: po.vendorName,
        totalAmount: Number(po.totalAmount),
        status: po.status,
      };
    }
  }
  if (opts.workOrderId) {
    const wo = await prisma.subcontractWorkOrder.findUnique({
      where: { id: opts.workOrderId },
      select: {
        woNumber: true,
        scope: true,
        contractValue: true,
        retentionPct: true,
        status: true,
        subcontractor: { select: { name: true, gstin: true, defaultTdsRate: true } },
      },
    });
    if (wo) {
      snapshot.workOrder = {
        woNumber: wo.woNumber,
        scope: wo.scope,
        contractValue: Number(wo.contractValue),
        retentionPct: Number(wo.retentionPct),
        status: wo.status,
        subcontractor: {
          name: wo.subcontractor.name,
          gstin: wo.subcontractor.gstin,
          defaultTdsRate: Number(wo.subcontractor.defaultTdsRate),
        },
      };
    }
  }
  if (opts.measurementId) {
    const m = await prisma.subcontractMeasurement.findUnique({
      where: { id: opts.measurementId },
      select: { periodLabel: true, totalAmount: true, status: true },
    });
    if (m) {
      snapshot.measurement = {
        periodLabel: m.periodLabel,
        totalAmount: Number(m.totalAmount),
        status: m.status,
      };
    }
  }

  return Object.keys(snapshot).length > 1 ? snapshot : null;
}

function normalizeManualBillLine(line: CreateBillLineInput): BillSnapshotLine {
  const qty = line.quantity != null ? Number(line.quantity) : 1;
  const rate = line.rate != null ? Number(line.rate) : Number(line.amount);
  const amount =
    line.amount != null && line.amount > 0
      ? round2(line.amount)
      : round2(qty * rate);
  return {
    ...(line.resourceId ? { resourceId: line.resourceId } : {}),
    description: line.description.trim(),
    hsnSacCode: line.hsnSacCode?.trim() || null,
    gstRate: Number(line.gstRate) || 0,
    quantity: qty,
    unit: line.unit?.trim() || '',
    rate: round2(rate),
    amount,
  };
}

function totalsFromBillLines(
  lines: BillSnapshotLine[],
  companyHasGstin: boolean,
): { subtotal: number; gstAmount: number } {
  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const gstAmount = companyHasGstin
    ? round2(lines.reduce((s, l) => s + l.amount * (l.gstRate / 100), 0))
    : 0;
  return { subtotal, gstAmount };
}

function mergeManualBillSnapshot(
  base: Prisma.JsonObject | null,
  opts: { lines?: BillSnapshotLine[]; notes?: string },
): Prisma.JsonObject {
  const snapshot: Prisma.JsonObject = base ? { ...base } : {};
  snapshot.capturedAt = new Date().toISOString();
  snapshot.source = 'MANUAL';
  if (opts.lines?.length) snapshot.lines = opts.lines;
  if (opts.notes?.trim()) snapshot.notes = opts.notes.trim();
  return snapshot;
}

export async function createBill(
  companyId: string,
  userId: string,
  role: Role | string,
  input: CreateBillInput,
) {
  await assertCanViewProject(companyId, userId, role as Role, input.projectId);
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, companyId },
  });
  if (!project) throw ApiError.notFound('Project');

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.1): vendor must belong to this company.
  if (input.vendorId) {
    const vendor = await prisma.vendor.findFirst({
      where: { id: input.vendorId, companyId },
      select: { id: true },
    });
    if (!vendor) throw ApiError.notFound('Vendor not found');
  }

  const company = await prisma.company.findFirst({
    where: { id: companyId },
    select: { gstin: true, subscriptionPlan: true },
  });

  if (company?.subscriptionPlan === 'INVENTORY') {
    if (input.category !== 'OTHER') {
      throw ApiError.badRequest(
        'Material vendor bills are created from a GRN or scan invoice in Procurement.',
      );
    }
    if (input.lines?.some((line) => line.resourceId)) {
      throw ApiError.badRequest(
        'Stock item lines belong on procurement bills, not manual vendor bills.',
      );
    }
    const poHint = (input as CreateBillInput & { poNumberHint?: string }).poNumberHint?.trim();
    if (input.purchaseOrderId || poHint) {
      throw ApiError.badRequest(
        'Link purchase orders via GRN or scan invoice in Procurement, not manual vendor bills.',
      );
    }
  }

  let subtotal = input.subtotal;
  let gstAmount = input.gstAmount ?? 0;
  let manualLines: BillSnapshotLine[] | undefined;

  if (input.lines?.length) {
    manualLines = input.lines.map(normalizeManualBillLine);
    const totals = totalsFromBillLines(manualLines, Boolean(company?.gstin));
    subtotal = totals.subtotal;
    gstAmount = totals.gstAmount;
  }

  const total = netTotal(subtotal, gstAmount, input.tdsAmount);

  // Capture a snapshot of any linked entities at creation time (audit trail).
  // Manual bills usually don't have PO/WO links, but if they do we preserve them.
  let snapshot = await buildBillSnapshot({
    purchaseOrderId: input.purchaseOrderId,
    workOrderId: (input as CreateBillInput & { workOrderId?: string }).workOrderId,
    measurementId: (input as CreateBillInput & { measurementId?: string }).measurementId,
  });

  if (manualLines?.length || input.notes?.trim()) {
    snapshot = mergeManualBillSnapshot(snapshot, {
      lines: manualLines,
      notes: input.notes,
    });
  }

  // PROC-B3: Validate that the PO belongs to the same company + project.
  if (input.purchaseOrderId) {
    const po = await prisma.purchaseOrder.findFirst({
      where: { id: input.purchaseOrderId, companyId, projectId: input.projectId },
      select: { id: true },
    });
    if (!po) throw ApiError.notFound('Purchase order not found in this project');
  }

  // R9-B6: Resolve poNumberHint → purchaseOrderId for AI/bulk-created bills.
  // When AI extracts a PO number reference, link the bill to that PO.
  if (!input.purchaseOrderId && (input as CreateBillInput & { poNumberHint?: string }).poNumberHint) {
    const hint = (input as CreateBillInput & { poNumberHint?: string }).poNumberHint!.trim();
    const matchedPo = await prisma.purchaseOrder.findFirst({
      where: { poNumber: hint, companyId, projectId: input.projectId },
      select: { id: true },
    });
    if (matchedPo) {
      input.purchaseOrderId = matchedPo.id;
    }
  }

  const bill = await prisma.bill.create({
    data: {
      projectId: input.projectId,
      companyId,
      billNumber: input.billNumber || await nextSequentialNumber(companyId, 'bill'),
      vendorName: input.vendorName,
      // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.1): optional party-master link.
      ...(input.vendorId ? { vendorId: input.vendorId } : {}),
      vendorGstin: input.vendorGstin,
      billDate: input.billDate,
      dueDate: input.dueDate,
      status: 'PENDING',
      subtotal,
      gstAmount,
      tdsAmount: input.tdsAmount,
      total,
      category: input.category,
      // PROC-B3: Persist purchaseOrderId FK (was missing - snapshot had it but row didn't).
      ...(input.purchaseOrderId ? { purchaseOrderId: input.purchaseOrderId } : {}),
      // PROC-B5: Persist vendor invoice attachment URL.
      ...(input.attachmentUrl ? { attachmentUrl: input.attachmentUrl } : {}),
      ...(snapshot ? { billSnapshot: snapshot } : {}),
    },
    include: { project: { select: { id: true, name: true } } },
  });

  return serializeBill(bill);
}

/**
 * Auto-create a DRAFT vendor bill for a GRN (received qty × PO line rate +
 * optional 18% GST when company has GSTIN). Idempotent on goodsReceiptId.
 * Used for both inventory and construction tenants so GRN → bill closes the loop.
 */
export async function createDraftBillFromGrn(opts: {
  companyId: string;
  projectId: string;
  purchaseOrderId: string;
  goodsReceiptId: string;
  grnNumber: string;
  receivedDate: Date;
  lines: Array<{ resourceId: string; quantity: number; unit: string }>;
}): Promise<BillListItem | null> {
  const company = await prisma.company.findFirst({
    where: { id: opts.companyId },
    select: { gstin: true },
  });
  if (!company) return null;

  const existing = await prisma.bill.findFirst({
    where: { goodsReceiptId: opts.goodsReceiptId },
    include: { project: { select: { id: true, name: true } } },
  });
  if (existing) return serializeBill(existing);

  const po = await prisma.purchaseOrder.findFirst({
    where: {
      id: opts.purchaseOrderId,
      companyId: opts.companyId,
      projectId: opts.projectId,
    },
    include: { lines: true },
  });
  if (!po) throw ApiError.notFound('Purchase order not found in this project');

  const poLineByResource = new Map(po.lines.map((l) => [l.resourceId, l]));
  const resourceIds = opts.lines.map((l) => l.resourceId);
  const catalog = await prisma.resource.findMany({
    where: { id: { in: resourceIds }, companyId: opts.companyId },
    select: { id: true, name: true, hsnSacCode: true, gstRate: true, unit: true },
  });
  const catalogById = new Map(catalog.map((r) => [r.id, r]));

  const lineBreakdown: Array<{
    resourceId: string;
    description: string;
    hsnSacCode: string | null;
    gstRate: number;
    quantity: number;
    unit: string;
    rate: number;
    amount: number;
  }> = [];
  let subtotal = 0;
  for (const line of opts.lines) {
    const poLine = poLineByResource.get(line.resourceId);
    if (!poLine) continue;
    const resource = catalogById.get(line.resourceId);
    const rate = Number(poLine.rate);
    const amount = round2(line.quantity * rate);
    subtotal = round2(subtotal + amount);
    lineBreakdown.push({
      resourceId: line.resourceId,
      description: resource?.name ?? 'Item',
      hsnSacCode: resource?.hsnSacCode ?? null,
      gstRate: Number(resource?.gstRate) || 0,
      quantity: line.quantity,
      unit: line.unit || resource?.unit || poLine.unit,
      rate,
      amount,
    });
  }

  // C4: GST from catalog/line rates (0/5/12/18/28), not a flat 18%.
  const gstAmount = company.gstin
    ? round2(lineBreakdown.reduce((s, l) => s + l.amount * (l.gstRate / 100), 0))
    : 0;
  const tdsAmount = 0;
  const total = netTotal(subtotal, gstAmount, tdsAmount);
  const billNumber = await nextSequentialNumber(opts.companyId, 'bill');

  const snapshot: Prisma.JsonObject = {
    capturedAt: new Date().toISOString(),
    source: 'AUTO_GRN',
    grnNumber: opts.grnNumber,
    goodsReceiptId: opts.goodsReceiptId,
    lines: lineBreakdown,
    purchaseOrder: {
      poNumber: po.poNumber,
      vendorName: po.vendorName,
      totalAmount: Number(po.totalAmount),
      status: po.status,
    },
  };

  const bill = await prisma.bill.create({
    data: {
      projectId: opts.projectId,
      companyId: opts.companyId,
      billNumber,
      vendorName: po.vendorName,
      vendorGstin: po.vendorGstin,
      billDate: opts.receivedDate,
      status: 'DRAFT',
      subtotal,
      gstAmount,
      tdsAmount,
      total,
      category: 'MATERIAL',
      purchaseOrderId: opts.purchaseOrderId,
      goodsReceiptId: opts.goodsReceiptId,
      billSnapshot: snapshot,
    },
    include: { project: { select: { id: true, name: true } } },
  });

  return serializeBill(bill);
}

export async function updateBill(
  companyId: string,
  id: string,
  access: ProjectAccessCtx,
  input: UpdateBillInput,
) {
  const bill = await prisma.bill.findFirst({ where: { id, companyId } });
  if (!bill) throw ApiError.notFound('Bill');
  await assertCanViewProject(companyId, access.userId, access.role, bill.projectId);
  if (bill.status === 'PAID') throw ApiError.conflict('Cannot edit a paid bill');

  const subtotal = input.subtotal ?? Number(bill.subtotal);
  const gstAmount = input.gstAmount ?? Number(bill.gstAmount);
  const tdsAmount = input.tdsAmount ?? Number(bill.tdsAmount);
  const total = netTotal(subtotal, gstAmount, tdsAmount);

  const updated = await prisma.bill.update({
    where: { id },
    data: {
      vendorName: input.vendorName,
      vendorGstin: input.vendorGstin,
      billDate: input.billDate,
      dueDate: input.dueDate,
      subtotal,
      gstAmount,
      tdsAmount,
      total,
      category: input.category,
    },
    include: { project: { select: { id: true, name: true } } },
  });
  return serializeBill(updated);
}

export async function approveBill(
  companyId: string,
  userId: string,
  id: string,
  access: ProjectAccessCtx,
) {
  const bill = await prisma.bill.findFirst({ where: { id, companyId } });
  if (!bill) throw ApiError.notFound('Bill');
  await assertCanViewProject(companyId, access.userId, access.role, bill.projectId);
  if (bill.status === 'PAID') throw ApiError.conflict('Bill already paid');
  if (bill.status === 'REJECTED') throw ApiError.badRequest('Rejected bills cannot be approved');
  if (bill.status !== 'DRAFT' && bill.status !== 'PENDING') {
    throw ApiError.badRequest(`Cannot approve a bill with status "${bill.status}"`);
  }

  const updated = await prisma.bill.update({
    where: { id },
    data: { status: 'APPROVED', approvedBy: userId },
    include: { project: { select: { id: true, name: true } } },
  });
  await invalidateBillSummaryCache(companyId, bill.projectId);
  return serializeBill(updated);
}

export async function rejectBill(
  companyId: string,
  _userId: string,
  id: string,
  access: ProjectAccessCtx,
) {
  const bill = await prisma.bill.findFirst({ where: { id, companyId } });
  if (!bill) throw ApiError.notFound('Bill');
  await assertCanViewProject(companyId, access.userId, access.role, bill.projectId);
  if (bill.status === 'PAID') throw ApiError.conflict('Cannot reject a paid bill');

  const updated = await prisma.bill.update({
    where: { id },
    data: { status: 'REJECTED' },
    include: { project: { select: { id: true, name: true } } },
  });
  await invalidateBillSummaryCache(companyId, bill.projectId);
  return serializeBill(updated);
}

export async function recordBillPayment(
  companyId: string,
  userId: string,
  id: string,
  input: RecordPaymentInput,
  access?: ProjectAccessCtx,
) {
  const bill = await prisma.bill.findFirst({ where: { id, companyId } });
  if (!bill) throw ApiError.notFound('Bill');
  if (access) {
    await assertCanViewProject(companyId, access.userId, access.role, bill.projectId);
  }
  if (bill.status === 'REJECTED') throw ApiError.badRequest('Cannot pay a rejected bill');
  if (bill.status === 'DRAFT' || bill.status === 'PENDING') {
    throw ApiError.badRequest('Bill must be approved before recording payment');
  }
  if (bill.status === 'PAID' && toNum(bill.paidAmount) >= toNum(bill.total)) {
    throw ApiError.conflict('Bill already fully paid');
  }

  const newPaid = round2(toNum(bill.paidAmount) + input.amount);
  const total = toNum(bill.total);
  if (newPaid > total + 0.01) {
    throw ApiError.badRequest('Payment exceeds bill net payable');
  }

  const isFullyPaid = newPaid >= total;
  const status = isFullyPaid ? 'PAID' : 'APPROVED';
  const paymentEntryDate = businessDateFromInstant(input.paymentDate ?? new Date());
  const company = await prisma.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { subscriptionPlan: true },
  });
  const inventoryTenant = company.subscriptionPlan === 'INVENTORY';

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.bill.update({
      where: { id },
      data: {
        paidAmount: newPaid,
        paidAt: isFullyPaid ? paymentEntryDate : bill.paidAt,
        status,
      },
      include: { project: { select: { id: true, name: true } } },
    });

    await tx.journalEntry.create({
      data: {
        companyId,
        projectId: bill.projectId,
        entryDate: paymentEntryDate,
        description: `Payment to vendor for bill ${bill.billNumber}`,
        reference: input.reference ?? bill.billNumber,
        debitAccount: 'Accounts Payable',
        creditAccount: 'Bank/Cash',
        amount: input.amount,
        createdBy: userId,
      },
    });

    const { postAutoInventoryCashBook } = await import('./cash-book.service');
    const cashBook = await postAutoInventoryCashBook(tx, {
      companyId,
      recordedBy: userId,
      entryDate: paymentEntryDate,
      direction: 'OUT',
      entryType: 'VENDOR_PAYMENT',
      method: input.method ?? 'BANK',
      amount: input.amount,
      description: `Payment for bill ${bill.billNumber} · ${bill.vendorName}`,
      reference: input.reference ?? bill.billNumber,
      category: bill.category === 'MATERIAL' ? 'RAW_MATERIAL' : 'MISC',
      billId: bill.id,
      vendorId: bill.vendorId,
      inventoryTenant,
    });

    return { result, cashBook };
  });

  if (updated.cashBook) {
    const { auditAutoCashBookPost } = await import('./cash-book.service');
    await auditAutoCashBookPost(companyId, userId, updated.cashBook);
  }

  await invalidateBillSummaryCache(companyId, bill.projectId);
  return serializeBill(updated.result);
}

export async function payBill(
  companyId: string,
  userId: string,
  id: string,
  access: ProjectAccessCtx,
) {
  const bill = await prisma.bill.findFirst({ where: { id, companyId } });
  if (!bill) throw ApiError.notFound('Bill');
  await assertCanViewProject(companyId, access.userId, access.role, bill.projectId);
  if (bill.status !== 'APPROVED' && bill.status !== 'PAID') {
    throw ApiError.conflict('Bill must be approved before marking as paid');
  }

  const remaining = round2(toNum(bill.total) - toNum(bill.paidAmount));
  if (remaining <= 0) {
    throw ApiError.conflict('Bill already fully paid');
  }

  return recordBillPayment(
    companyId,
    userId,
    id,
    {
      amount: remaining,
      method: 'BANK',
    },
    access,
  );
}

export async function deleteBill(companyId: string, id: string, access: ProjectAccessCtx) {
  const bill = await prisma.bill.findFirst({ where: { id, companyId } });
  if (!bill) throw ApiError.notFound('Bill');
  await assertCanViewProject(companyId, access.userId, access.role, bill.projectId);
  if (!['DRAFT', 'PENDING', 'REJECTED'].includes(bill.status)) {
    throw ApiError.conflict('Only DRAFT, PENDING or REJECTED bills can be deleted');
  }
  return prisma.bill.delete({ where: { id } });
}

export async function getBillSummary(
  companyId: string,
  access: ProjectAccessCtx,
  projectId?: string,
) {
  const where: Record<string, unknown> = { companyId };
  if ((await applyProjectListScope(companyId, access, where, projectId)) === 'empty') {
    return {
      byCategory: [] as Array<{ category: string; total: number; count: number }>,
      pendingCount: 0,
      pendingAmount: 0,
      totalSpend: 0,
      totalPaid: 0,
      billCount: 0,
    };
  }

  const bills = await prisma.bill.findMany({
    where,
    select: { category: true, status: true, total: true, paidAmount: true },
  });

  const byCategory: Record<string, { total: number; count: number }> = {};
  let pendingCount = 0;
  let pendingAmount = 0;
  let totalSpend = 0;
  let totalPaid = 0;

  for (const b of bills) {
    // FIX (FIN-M11): Exclude REJECTED bills from spend totals - they are not
    // valid financial obligations.
    if (b.status === 'REJECTED') continue;
    // Draft auto-bills are not financial obligations until confirmed.
    if (b.status === 'DRAFT') continue;
    const total = Number(b.total);
    const paid = Number(b.paidAmount);
    const cat = b.category;
    if (!byCategory[cat]) byCategory[cat] = { total: 0, count: 0 };
    byCategory[cat].total += total;
    byCategory[cat].count += 1;
    totalSpend += total;
    totalPaid += paid;
    if (b.status === 'PENDING') {
      pendingCount += 1;
      pendingAmount += total;
    }
  }

  return {
    byCategory: Object.entries(byCategory).map(([category, v]) => ({
      category,
      total: round2(v.total),
      count: v.count,
    })),
    pendingCount,
    pendingAmount: round2(pendingAmount),
    totalSpend: round2(totalSpend),
    totalPaid: round2(totalPaid),
    billCount: bills.length,
  };
}
