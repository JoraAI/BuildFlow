/**
 * Inventory auditor multi-shop membership + GST handoff packs.
 */
import { GstHandoffStatus, Prisma, Role } from '@prisma/client';
import {
  MAX_INVENTORY_AUDITORS,
  getGstTaxCodeLabels,
  type AuditorManualEntryInput,
  type CreateGstHandoffPackInput,
  type UpdateGstHandoffPackDraftInput,
  type UpdateGstHandoffPackStatusInput,
} from '@buildflow/shared';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { recordAudit } from '../utils/audit';
import {
  buildGstr1OfflineExcel,
  buildGstr1OfflineJson,
  buildGstr1OfflineSectionFiles,
  resolveStateCode,
  zipSectionFiles,
} from './gstr1-offline.service';
import {
  buildBankOnlyExcel,
  buildGroupsAnalysis,
  buildPackBalanceSheet,
  buildPackBooksExcel,
  buildPackPeriodPnL,
  buildPnLOnlyExcel,
  groupBankByPaymentMode,
} from './auditor-books.service';

export async function countAuditorsForCompany(companyId: string): Promise<number> {
  const [users, pending] = await Promise.all([
    prisma.auditorMembership.count({ where: { companyId, isActive: true } }),
    prisma.userInvite.count({
      where: {
        companyId,
        role: Role.AUDITOR,
        acceptedAt: null,
        expiresAt: { gt: new Date() },
      },
    }),
  ]);
  return users + pending;
}

export async function assertAuditorSlotAvailable(companyId: string): Promise<void> {
  const n = await countAuditorsForCompany(companyId);
  if (n >= MAX_INVENTORY_AUDITORS) {
    throw ApiError.conflict(`This shop already has ${MAX_INVENTORY_AUDITORS} auditors`);
  }
}

export async function ensureAuditorMembership(opts: {
  userId: string;
  companyId: string;
  invitedById?: string | null;
}): Promise<void> {
  await prisma.auditorMembership.upsert({
    where: { userId_companyId: { userId: opts.userId, companyId: opts.companyId } },
    create: {
      userId: opts.userId,
      companyId: opts.companyId,
      invitedById: opts.invitedById ?? null,
      isActive: true,
    },
    update: { isActive: true, invitedById: opts.invitedById ?? undefined },
  });
}

export async function listAuditorMemberships(userId: string) {
  const rows = await prisma.auditorMembership.findMany({
    where: { userId, isActive: true },
    orderBy: { createdAt: 'asc' },
    select: {
      companyId: true,
      company: {
        select: {
          id: true,
          name: true,
          inventoryVertical: true,
          inventoryProfile: true,
          subscriptionPlan: true,
        },
      },
    },
  });

  const companyIds = rows.map((r) => r.company.id);
  const openPacks =
    companyIds.length === 0
      ? []
      : await prisma.gstHandoffPack.groupBy({
          by: ['companyId'],
          where: {
            companyId: { in: companyIds },
            status: { in: [GstHandoffStatus.SENT, GstHandoffStatus.IN_PROGRESS] },
          },
          _count: { _all: true },
        });
  const openByCompany = new Map(openPacks.map((r) => [r.companyId, r._count._all]));

  return rows.map((r) => ({
    companyId: r.company.id,
    companyName: r.company.name,
    inventoryVertical: r.company.inventoryVertical,
    inventoryProfile: r.company.inventoryProfile,
    subscriptionPlan: r.company.subscriptionPlan,
    openPackCount: openByCompany.get(r.company.id) ?? 0,
  }));
}

export async function revokeAuditorMembership(
  companyId: string,
  userId: string,
  actorId: string,
): Promise<void> {
  const membership = await prisma.auditorMembership.findUnique({
    where: { userId_companyId: { userId, companyId } },
  });
  if (!membership?.isActive) throw ApiError.notFound('Auditor not found on this shop');

  await prisma.auditorMembership.update({
    where: { id: membership.id },
    data: { isActive: false },
  });

  const remaining = await prisma.auditorMembership.count({
    where: { userId, isActive: true },
  });
  if (remaining === 0) {
    await prisma.user.update({
      where: { id: userId },
      data: {
        isActive: false,
        email: `deleted.${userId.replace(/-/g, '')}@deleted.buildflow.local`,
        phone: null,
      },
    });
  } else if (
    (
      await prisma.user.findUnique({
        where: { id: userId },
        select: { companyId: true },
      })
    )?.companyId === companyId
  ) {
    const next = await prisma.auditorMembership.findFirst({
      where: { userId, isActive: true },
      select: { companyId: true },
    });
    if (next) {
      await prisma.user.update({ where: { id: userId }, data: { companyId: next.companyId } });
    }
  }

  await recordAudit({
    companyId,
    userId: actorId,
    action: 'DELETE',
    entityType: 'auditor_membership',
    entityId: membership.id,
    oldValue: { userId },
  });
}

function monthLabel(start: Date, end: Date): string {
  const fmt = (d: Date) =>
    d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const a = fmt(start);
  const b = fmt(end);
  return a === b ? a : `${a} – ${b}`;
}

export async function createGstHandoffPack(
  companyId: string,
  actorId: string,
  input: CreateGstHandoffPackInput,
) {
  const periodStart = new Date(`${input.periodStart}T00:00:00.000Z`);
  const periodEnd = new Date(`${input.periodEnd}T00:00:00.000Z`);
  if (periodEnd < periodStart) throw ApiError.badRequest('periodEnd must be on or after periodStart');

  const pack = await prisma.gstHandoffPack.create({
    data: {
      companyId,
      periodStart,
      periodEnd,
      label: input.label?.trim() || monthLabel(periodStart, periodEnd),
      notes: input.notes ?? null,
      status: GstHandoffStatus.DRAFT,
    },
  });
  await recordAudit({
    companyId,
    userId: actorId,
    action: 'CREATE',
    entityType: 'gst_handoff_pack',
    entityId: pack.id,
    newValue: { label: pack.label, periodStart: input.periodStart, periodEnd: input.periodEnd },
  });
  return serializePack(pack);
}

/** Owner/IM may clear any pack (including sent) so auditor inbox can be reset for re-testing. */
export async function deleteOwnerPack(companyId: string, packId: string, actorId: string) {
  const pack = await prisma.gstHandoffPack.findFirst({ where: { id: packId, companyId } });
  if (!pack) throw ApiError.notFound('Pack not found');
  await prisma.gstHandoffPack.delete({ where: { id: packId } });
  await recordAudit({
    companyId,
    userId: actorId,
    action: 'DELETE',
    entityType: 'gst_handoff_pack',
    entityId: packId,
    oldValue: { status: pack.status, label: pack.label },
  });
  return { deleted: true as const };
}

/** @deprecated Use deleteOwnerPack — kept name alias for older call sites/tests. */
export const deleteDraftPack = deleteOwnerPack;

export async function updateGstHandoffPackDraft(
  companyId: string,
  packId: string,
  actorId: string,
  input: UpdateGstHandoffPackDraftInput,
) {
  const pack = await prisma.gstHandoffPack.findFirst({ where: { id: packId, companyId } });
  if (!pack) throw ApiError.notFound('Pack not found');
  if (pack.status !== GstHandoffStatus.DRAFT) {
    throw ApiError.badRequest('Only draft packs can be edited');
  }
  const updated = await prisma.gstHandoffPack.update({
    where: { id: packId },
    data: {
      ...(input.label !== undefined ? { label: input.label.trim() } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.openingCashBalance !== undefined
        ? { openingCashBalance: input.openingCashBalance }
        : {}),
    },
  });
  await recordAudit({
    companyId,
    userId: actorId,
    action: 'UPDATE',
    entityType: 'gst_handoff_pack',
    entityId: packId,
    newValue: {
      label: updated.label,
      notes: updated.notes,
      openingCashBalance:
        updated.openingCashBalance == null ? null : Number(updated.openingCashBalance),
    },
  });
  return serializePack(updated);
}

export async function sendGstHandoffPack(companyId: string, packId: string, actorId: string) {
  const pack = await prisma.gstHandoffPack.findFirst({ where: { id: packId, companyId } });
  if (!pack) throw ApiError.notFound('Pack not found');
  if (pack.status !== GstHandoffStatus.DRAFT) {
    throw ApiError.badRequest('Only draft packs can be sent');
  }
  if (pack.openingCashBalance == null) {
    throw ApiError.badRequest('Enter opening cash/bank for the period start before sending');
  }

  const detail = await buildPackSlices(companyId, packId, pack.periodStart, pack.periodEnd);
  const opening = Number(pack.openingCashBalance);
  const bankClosing = opening + detail.bankIn - detail.bankOut;
  const periodStart = pack.periodStart.toISOString().slice(0, 10);
  const periodEnd = pack.periodEnd.toISOString().slice(0, 10);
  const [pnl, balanceSheet] = await Promise.all([
    buildPackPeriodPnL(companyId, periodStart, periodEnd),
    buildPackBalanceSheet(companyId, periodEnd, bankClosing),
  ]);
  const groups = buildGroupsAnalysis(detail.journals, detail.bank);
  const companyMeta = await prisma.company.findUnique({
    where: { id: companyId },
    select: { inventoryVertical: true, inventoryProfile: true },
  });
  const taxCode = getGstTaxCodeLabels(companyMeta?.inventoryVertical, companyMeta?.inventoryProfile);
  const snapshot = {
    bank: detail.bank,
    journals: detail.journals,
    gst: detail.gst,
    openingCashBalance: opening,
    bankIn: detail.bankIn,
    bankOut: detail.bankOut,
    bankNet: detail.bankNet,
    bankClosing,
    // legacy key kept for older clients
    bankTotal: bankClosing,
    taxCode,
    pnl,
    balanceSheet,
    groups,
  };

  const updated = await prisma.gstHandoffPack.update({
    where: { id: packId },
    data: {
      status: GstHandoffStatus.SENT,
      sentAt: new Date(),
      sentById: actorId,
      snapshot: snapshot as Prisma.InputJsonValue,
    },
  });
  await recordAudit({
    companyId,
    userId: actorId,
    action: 'SEND',
    entityType: 'gst_handoff_pack',
    entityId: packId,
  });
  return {
    ...serializePack(updated),
    missingHsnLines: detail.gst.missingHsnLines,
    hsnWarning:
      detail.gst.missingHsnLines > 0
        ? `${detail.gst.missingHsnLines} sales lines missing HSN/SAC — auditors will flag this.`
        : null,
  };
}

export async function listOwnerPacks(companyId: string) {
  const rows = await prisma.gstHandoffPack.findMany({
    where: { companyId },
    orderBy: [{ periodEnd: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.map(serializePack);
}

export async function listAuditorInbox(userId: string, companyId: string) {
  const membership = await prisma.auditorMembership.findUnique({
    where: { userId_companyId: { userId, companyId } },
  });
  if (!membership?.isActive) throw ApiError.forbidden('Not an auditor on this shop');

  const rows = await prisma.gstHandoffPack.findMany({
    where: {
      companyId,
      status: { in: [GstHandoffStatus.SENT, GstHandoffStatus.IN_PROGRESS, GstHandoffStatus.FILED] },
    },
    orderBy: [{ sentAt: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.map(serializePack);
}

type PackRow = {
  id: string;
  companyId: string;
  periodStart: Date;
  periodEnd: Date;
  label: string;
  status: GstHandoffStatus;
  notes: string | null;
  openingCashBalance: Prisma.Decimal | number | null;
  snapshot: Prisma.JsonValue | null;
  sentAt: Date | null;
  filedAt: Date | null;
  createdAt: Date;
};

function addHsn(
  hsnMap: Map<string, { hsn: string; taxable: number; tax: number; qty: number; lineCount: number }>,
  hsnRaw: string | null | undefined,
  taxable: number,
  rate: number,
  qty: number,
): boolean {
  const hsn = hsnRaw?.trim() || '';
  const missing = !hsn;
  const key = hsn || '(missing)';
  const cur = hsnMap.get(key) ?? { hsn: key, taxable: 0, tax: 0, qty: 0, lineCount: 0 };
  cur.taxable += taxable;
  cur.tax += (taxable * rate) / 100;
  cur.qty += qty;
  cur.lineCount += 1;
  hsnMap.set(key, cur);
  return missing;
}

function parseBillSnapshotLines(snapshot: Prisma.JsonValue | null): Array<{
  description: string;
  qty: number;
  taxable: number;
  gstRate: number;
  hsn: string | null;
}> {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return [];
  const lines = (snapshot as { lines?: unknown }).lines;
  if (!Array.isArray(lines)) return [];
  return lines.map((raw, idx) => {
    const l = (raw ?? {}) as Record<string, unknown>;
    const qty = Number(l.quantity ?? l.qty ?? 0) || 0;
    const rate = Number(l.rate ?? l.unitRate ?? 0) || 0;
    const amount = Number(l.amount ?? qty * rate) || 0;
    const gstRate = Number(l.gstRate ?? l.gst ?? 0) || 0;
    const hsn = typeof l.hsn === 'string' ? l.hsn : typeof l.hsnSacCode === 'string' ? l.hsnSacCode : null;
    return {
      description: String(l.description ?? `Line ${idx + 1}`),
      qty,
      taxable: amount,
      gstRate,
      hsn: hsn?.trim() || null,
    };
  });
}

async function buildPackSlices(
  companyId: string,
  packId: string,
  periodStart: Date,
  periodEnd: Date,
) {
  const start = periodStart;
  const endExclusive = new Date(periodEnd);
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { auditorIncludeNonGst: true },
  });
  const includeNonGst = Boolean(company?.auditorIncludeNonGst);

  const [bank, journals, invoices, bills, creditNotes, debitNotes, manualEntries] = await Promise.all([
    prisma.inventoryCashBookEntry.findMany({
      where: { companyId, entryDate: { gte: start, lt: endExclusive } },
      orderBy: { entryDate: 'asc' },
      select: {
        id: true,
        entryDate: true,
        paymentMode: true,
        amount: true,
        description: true,
        entryType: true,
        direction: true,
      },
    }),
    prisma.journalEntry.findMany({
      where: { companyId, entryDate: { gte: start, lt: endExclusive } },
      orderBy: { entryDate: 'asc' },
      select: {
        id: true,
        entryDate: true,
        description: true,
        debitAccount: true,
        creditAccount: true,
        amount: true,
        reference: true,
      },
    }),
    prisma.invoice.findMany({
      where: {
        companyId,
        invoiceDate: { gte: start, lt: endExclusive },
        status: { not: 'DRAFT' },
        // Default: GST tax invoices only. Owner may opt Non-GST (BS) into books.
        ...(includeNonGst ? {} : { taxMode: 'GST' as const }),
      },
      select: {
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        clientName: true,
        clientGstin: true,
        clientState: true,
        taxMode: true,
        gstRate: true,
        total: true,
        subtotal: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        gstAmount: true,
        lineItems: {
          select: {
            id: true,
            description: true,
            quantity: true,
            rate: true,
            amount: true,
            gstRate: true,
            hsnSacCode: true,
          },
        },
      },
    }),
    prisma.bill.findMany({
      where: {
        companyId,
        billDate: { gte: start, lt: endExclusive },
        status: { notIn: ['DRAFT', 'REJECTED'] },
      },
      select: {
        id: true,
        billNumber: true,
        billDate: true,
        vendorName: true,
        vendorGstin: true,
        subtotal: true,
        total: true,
        gstAmount: true,
        billSnapshot: true,
      },
    }),
    prisma.creditNote.findMany({
      where: { companyId, status: 'ISSUED', creditDate: { gte: start, lt: endExclusive } },
      select: {
        id: true,
        creditNoteNumber: true,
        creditDate: true,
        customerName: true,
        subtotal: true,
        total: true,
        gstAmount: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        customer: { select: { gstin: true } },
        invoice: {
          select: { clientGstin: true, clientState: true, invoiceNumber: true },
        },
        lines: {
          select: {
            id: true,
            description: true,
            quantity: true,
            rate: true,
            amount: true,
            gstRate: true,
            resourceId: true,
            hsnSacCode: true,
          },
        },
      },
    }),
    prisma.debitNote.findMany({
      where: { companyId, status: 'ISSUED', debitDate: { gte: start, lt: endExclusive } },
      select: {
        id: true,
        debitNoteNumber: true,
        debitDate: true,
        vendorName: true,
        subtotal: true,
        total: true,
        gstAmount: true,
        cgstAmount: true,
        sgstAmount: true,
        igstAmount: true,
        vendor: { select: { gstin: true } },
        bill: { select: { vendorGstin: true, billNumber: true } },
        lines: {
          select: {
            id: true,
            description: true,
            quantity: true,
            rate: true,
            amount: true,
            gstRate: true,
            resourceId: true,
            hsnSacCode: true,
          },
        },
      },
    }),
    prisma.auditorManualEntry.findMany({
      where: { packId },
      orderBy: { entryDate: 'asc' },
      select: {
        id: true,
        entryType: true,
        entryDate: true,
        amount: true,
        narration: true,
        createdBy: { select: { name: true } },
        createdAt: true,
      },
    }),
  ]);

  // Credit/Debit note lines store resourceId without a Prisma relation — resolve HSN in one query.
  const noteResourceIds = [
    ...new Set(
      [...creditNotes, ...debitNotes]
        .flatMap((n) => n.lines.map((li) => li.resourceId))
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const noteResources =
    noteResourceIds.length === 0
      ? []
      : await prisma.resource.findMany({
          where: { id: { in: noteResourceIds }, companyId },
          select: { id: true, hsnSacCode: true },
        });
  const hsnByResourceId = new Map(
    noteResources.map((r) => [r.id, r.hsnSacCode?.trim() || null] as const),
  );

  const hsnMap = new Map<
    string,
    { hsn: string; taxable: number; tax: number; qty: number; lineCount: number }
  >();
  let missingHsnLines = 0;
  let b2bCount = 0;
  let b2cCount = 0;

  const invoiceRows = invoices.map((i) => {
    const hasGstin = Boolean(i.clientGstin?.trim());
    if (hasGstin) b2bCount += 1;
    else b2cCount += 1;

    const lines = i.lineItems.map((li) => {
      const taxable = Number(li.amount);
      const rate = Number(li.gstRate);
      if (addHsn(hsnMap, li.hsnSacCode, taxable, rate, Number(li.quantity))) missingHsnLines += 1;
      return {
        id: li.id,
        description: li.description,
        qty: Number(li.quantity),
        rate: Number(li.rate),
        taxable,
        gstRate: rate,
        hsn: li.hsnSacCode?.trim() || null,
      };
    });

    return {
      id: i.id,
      number: i.invoiceNumber,
      date: i.invoiceDate.toISOString().slice(0, 10),
      clientName: i.clientName,
      clientGstin: i.clientGstin,
      clientState: i.clientState,
      taxMode: (i.taxMode as 'GST' | 'NON_GST' | undefined) ?? 'GST',
      gstRate: Number(i.gstRate),
      total: Number(i.total),
      taxable: Number(i.subtotal ?? 0),
      cgst: Number(i.cgstAmount ?? 0),
      sgst: Number(i.sgstAmount ?? 0),
      igst: Number(i.igstAmount ?? 0),
      bucket: hasGstin ? ('B2B' as const) : ('B2C' as const),
      lines,
    };
  });

  const creditNoteRows = creditNotes.map((cn) => {
    const gstin = cn.customer?.gstin ?? cn.invoice?.clientGstin ?? null;
    const partyState = cn.invoice?.clientState ?? null;
    const lines = cn.lines.map((li) => {
      const taxable = Number(li.amount);
      const rate = Number(li.gstRate);
      // Prefer persisted line HSN (frozen at note create); fall back to catalog.
      const hsn =
        (typeof li.hsnSacCode === 'string' && li.hsnSacCode.trim()) ||
        (li.resourceId ? hsnByResourceId.get(li.resourceId) ?? null : null) ||
        null;
      // Match GSTR-1 HSN: credit notes reduce taxable/qty (do not add as sales).
      if (addHsn(hsnMap, hsn, -taxable, rate, -Number(li.quantity))) missingHsnLines += 1;
      return {
        id: li.id,
        description: li.description,
        qty: Number(li.quantity),
        rate: Number(li.rate),
        taxable,
        gstRate: rate,
        hsn,
      };
    });
    return {
      id: cn.id,
      number: cn.creditNoteNumber,
      date: cn.creditDate.toISOString().slice(0, 10),
      partyName: cn.customerName,
      partyGstin: gstin,
      partyState,
      againstInvoice: cn.invoice?.invoiceNumber ?? null,
      taxable: Number(cn.subtotal),
      total: Number(cn.total),
      gst: Number(cn.gstAmount),
      cgst: Number(cn.cgstAmount),
      sgst: Number(cn.sgstAmount),
      igst: Number(cn.igstAmount),
      lines,
    };
  });

  const debitNoteRows = debitNotes.map((dn) => {
    const gstin = dn.vendor?.gstin ?? dn.bill?.vendorGstin ?? null;
    // Purchase DNs are for books review only — do not fold into sales HSN / GSTR-1.
    const lines = dn.lines.map((li) => {
      const taxable = Number(li.amount);
      const rate = Number(li.gstRate);
      const hsn =
        (typeof li.hsnSacCode === 'string' && li.hsnSacCode.trim()) ||
        (li.resourceId ? hsnByResourceId.get(li.resourceId) ?? null : null) ||
        null;
      return {
        id: li.id,
        description: li.description,
        qty: Number(li.quantity),
        rate: Number(li.rate),
        taxable,
        gstRate: rate,
        hsn,
      };
    });
    return {
      id: dn.id,
      number: dn.debitNoteNumber,
      date: dn.debitDate.toISOString().slice(0, 10),
      partyName: dn.vendorName,
      partyGstin: gstin,
      againstBill: dn.bill?.billNumber ?? null,
      taxable: Number(dn.subtotal),
      total: Number(dn.total),
      gst: Number(dn.gstAmount),
      cgst: Number(dn.cgstAmount),
      sgst: Number(dn.sgstAmount),
      igst: Number(dn.igstAmount),
      lines,
    };
  });

  const billRows = bills.map((b) => {
    // Purchase HSN stays on bill lines for purchase review; sales HSN tab uses invoices/CNs only.
    const lines = parseBillSnapshotLines(b.billSnapshot);
    return {
      id: b.id,
      number: b.billNumber,
      date: b.billDate.toISOString().slice(0, 10),
      vendorName: b.vendorName,
      vendorGstin: b.vendorGstin,
      taxable: Number(b.subtotal ?? 0),
      total: Number(b.total),
      gst: Number(b.gstAmount ?? 0),
      lines,
    };
  });

  const rateMap = new Map<string, { rate: number; taxable: number; tax: number; count: number }>();
  for (const inv of invoiceRows) {
    for (const line of inv.lines) {
      const key = String(line.gstRate);
      const cur = rateMap.get(key) ?? { rate: line.gstRate, taxable: 0, tax: 0, count: 0 };
      cur.taxable += line.taxable;
      cur.tax += (line.taxable * line.gstRate) / 100;
      cur.count += 1;
      rateMap.set(key, cur);
    }
  }
  // Net issued credit notes from rate-wise sales (align with GSTR-1 taxable).
  for (const cn of creditNoteRows) {
    for (const line of cn.lines) {
      const key = String(line.gstRate);
      const cur = rateMap.get(key) ?? { rate: line.gstRate, taxable: 0, tax: 0, count: 0 };
      cur.taxable -= line.taxable;
      cur.tax -= (line.taxable * line.gstRate) / 100;
      rateMap.set(key, cur);
    }
  }

  const gstSummary = {
    invoiceCount: invoices.length,
    billCount: bills.length,
    creditNoteCount: creditNotes.length,
    debitNoteCount: debitNotes.length,
    invoiceTaxable: invoices.reduce((a, i) => a + Number(i.subtotal ?? 0), 0),
    invoiceCgst: invoices.reduce((a, i) => a + Number(i.cgstAmount ?? 0), 0),
    invoiceSgst: invoices.reduce((a, i) => a + Number(i.sgstAmount ?? 0), 0),
    invoiceIgst: invoices.reduce((a, i) => a + Number(i.igstAmount ?? 0), 0),
    invoiceGst: invoices.reduce((a, i) => a + Number(i.gstAmount ?? 0), 0),
    billGst: bills.reduce((a, b) => a + Number(b.gstAmount ?? 0), 0),
    billTaxable: bills.reduce((a, b) => a + Number(b.subtotal ?? 0), 0),
    billTotal: bills.reduce((a, b) => a + Number(b.total ?? 0), 0),
    creditNoteGst: creditNotes.reduce((a, c) => a + Number(c.gstAmount ?? 0), 0),
    debitNoteGst: debitNotes.reduce((a, d) => a + Number(d.gstAmount ?? 0), 0),
    b2bCount,
    b2cCount,
    missingHsnLines,
    rateWise: [...rateMap.values()].sort((a, b) => a.rate - b.rate),
    hsnSummary: [...hsnMap.values()].sort((a, b) => a.hsn.localeCompare(b.hsn)),
  };

  return {
    id: packId,
    companyId,
    periodStart: periodStart.toISOString().slice(0, 10),
    periodEnd: periodEnd.toISOString().slice(0, 10),
    bank: bank.map((b) => ({
      id: b.id,
      paymentMode: b.paymentMode,
      entryType: b.entryType,
      direction: b.direction,
      description: b.description,
      amount: Number(b.amount),
      entryDate: b.entryDate.toISOString().slice(0, 10),
    })),
    journals: journals.map((j) => ({
      id: j.id,
      entryDate: j.entryDate.toISOString().slice(0, 10),
      description: j.description,
      debitAccount: j.debitAccount,
      creditAccount: j.creditAccount,
      amount: Number(j.amount),
      reference: j.reference,
    })),
    gst: {
      ...gstSummary,
      invoices: invoiceRows,
      bills: billRows,
      creditNotes: creditNoteRows,
      debitNotes: debitNoteRows,
    },
    manualEntries: manualEntries.map((m) => ({
      id: m.id,
      entryType: m.entryType,
      entryDate: m.entryDate.toISOString().slice(0, 10),
      amount: m.amount == null ? null : Number(m.amount),
      narration: m.narration,
      createdByName: m.createdBy.name,
      createdAt: m.createdAt.toISOString(),
    })),
    ...summarizeBankMovement(bank),
  };
}

function summarizeBankMovement(
  bank: Array<{ amount: unknown; direction: string; entryType: string }>,
) {
  let bankIn = 0;
  let bankOut = 0;
  for (const b of bank) {
    if (b.entryType === 'OPENING') continue;
    const amt = Number(b.amount);
    if (b.direction === 'IN') bankIn += amt;
    else bankOut += amt;
  }
  return {
    bankIn: Number(bankIn.toFixed(2)),
    bankOut: Number(bankOut.toFixed(2)),
    bankNet: Number((bankIn - bankOut).toFixed(2)),
    /** @deprecated use bankClosing with owner opening; kept as net for drafts without opening */
    bankTotal: Number((bankIn - bankOut).toFixed(2)),
  };
}

/** Prefill hint: signed OPENING cash-book rows on or before period start. */
async function suggestOpeningCashBalance(companyId: string, periodStart: Date): Promise<number | null> {
  const rows = await prisma.inventoryCashBookEntry.findMany({
    where: { companyId, entryType: 'OPENING', entryDate: { lte: periodStart } },
    select: { amount: true, direction: true },
  });
  if (rows.length === 0) return null;
  let sum = 0;
  for (const r of rows) {
    const amt = Number(r.amount);
    sum += r.direction === 'IN' ? amt : -amt;
  }
  return Number(sum.toFixed(2));
}

type PackGstSlice = Awaited<ReturnType<typeof buildPackSlices>>['gst'];

function normalizeInvoiceRow(raw: unknown): PackGstSlice['invoices'][number] {
  const i = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const clientGstin =
    typeof i.clientGstin === 'string' ? i.clientGstin : i.clientGstin == null ? null : String(i.clientGstin);
  const hasGstin = Boolean(clientGstin?.trim());
  const bucket =
    i.bucket === 'B2B' || i.bucket === 'B2C' ? i.bucket : hasGstin ? ('B2B' as const) : ('B2C' as const);
  const lines = Array.isArray(i.lines)
    ? i.lines.map((liRaw, idx) => {
        const li = (liRaw && typeof liRaw === 'object' ? liRaw : {}) as Record<string, unknown>;
        return {
          id: String(li.id ?? `line-${idx}`),
          description: String(li.description ?? ''),
          qty: Number(li.qty ?? 0) || 0,
          rate: Number(li.rate ?? 0) || 0,
          taxable: Number(li.taxable ?? 0) || 0,
          gstRate: Number(li.gstRate ?? 0) || 0,
          hsn: typeof li.hsn === 'string' ? li.hsn : li.hsn == null ? null : String(li.hsn),
        };
      })
    : [];
  return {
    id: String(i.id ?? ''),
    number: String(i.number ?? ''),
    date: String(i.date ?? ''),
    clientName: typeof i.clientName === 'string' ? i.clientName : String(i.clientName ?? ''),
    clientGstin,
    clientState: typeof i.clientState === 'string' ? i.clientState : i.clientState == null ? null : String(i.clientState),
    taxMode: i.taxMode === 'NON_GST' ? ('NON_GST' as const) : ('GST' as const),
    gstRate: Number(i.gstRate ?? 0) || 0,
    total: Number(i.total ?? 0) || 0,
    taxable: Number(i.taxable ?? 0) || 0,
    cgst: Number(i.cgst ?? 0) || 0,
    sgst: Number(i.sgst ?? 0) || 0,
    igst: Number(i.igst ?? 0) || 0,
    bucket,
    lines,
  };
}

function normalizeNoteRow(raw: unknown): PackGstSlice['creditNotes'][number] {
  const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const lines = Array.isArray(n.lines)
    ? n.lines.map((liRaw, idx) => {
        const li = (liRaw && typeof liRaw === 'object' ? liRaw : {}) as Record<string, unknown>;
        return {
          id: String(li.id ?? `note-line-${idx}`),
          description: String(li.description ?? ''),
          qty: Number(li.qty ?? 0) || 0,
          rate: Number(li.rate ?? 0) || 0,
          taxable: Number(li.taxable ?? 0) || 0,
          gstRate: Number(li.gstRate ?? 0) || 0,
          hsn: typeof li.hsn === 'string' ? li.hsn : li.hsn == null ? null : String(li.hsn),
        };
      })
    : [];
  return {
    id: String(n.id ?? ''),
    number: String(n.number ?? ''),
    date: String(n.date ?? ''),
    partyName: String(n.partyName ?? ''),
    partyGstin:
      typeof n.partyGstin === 'string' ? n.partyGstin : n.partyGstin == null ? null : String(n.partyGstin),
    partyState:
      typeof n.partyState === 'string' ? n.partyState : n.partyState == null ? null : String(n.partyState),
    againstInvoice:
      typeof n.againstInvoice === 'string'
        ? n.againstInvoice
        : n.againstInvoice == null
          ? null
          : String(n.againstInvoice),
    taxable: Number(n.taxable ?? 0) || 0,
    total: Number(n.total ?? 0) || 0,
    gst: Number(n.gst ?? 0) || 0,
    cgst: Number(n.cgst ?? 0) || 0,
    sgst: Number(n.sgst ?? 0) || 0,
    igst: Number(n.igst ?? 0) || 0,
    lines,
  };
}

/** Fill missing arrays on older snapshots (pre-CN/DN / pre-HSN rollup). */
function normalizePackGst(raw: unknown): PackGstSlice {
  const g = (raw && typeof raw === 'object' ? raw : {}) as Partial<PackGstSlice>;
  const invoices = (Array.isArray(g.invoices) ? g.invoices : []).map(normalizeInvoiceRow);
  const creditNotes = (Array.isArray(g.creditNotes) ? g.creditNotes : []).map(normalizeNoteRow);
  const debitNotes = (Array.isArray(g.debitNotes) ? g.debitNotes : []).map((rawNote) => {
    const n = normalizeNoteRow(rawNote);
    const src = (rawNote && typeof rawNote === 'object' ? rawNote : {}) as Record<string, unknown>;
    return {
      ...n,
      againstBill:
        typeof src.againstBill === 'string'
          ? src.againstBill
          : src.againstBill == null
            ? null
            : String(src.againstBill),
    };
  });
  const b2bCount = invoices.filter((i) => i.bucket === 'B2B').length;
  const b2cCount = invoices.filter((i) => i.bucket === 'B2C').length;
  return {
    invoiceCount: Number(g.invoiceCount ?? invoices.length),
    billCount: Number(g.billCount ?? (Array.isArray(g.bills) ? g.bills.length : 0)),
    creditNoteCount: Number(g.creditNoteCount ?? creditNotes.length),
    debitNoteCount: Number(g.debitNoteCount ?? debitNotes.length),
    invoiceTaxable: Number(g.invoiceTaxable ?? 0),
    invoiceCgst: Number(g.invoiceCgst ?? 0),
    invoiceSgst: Number(g.invoiceSgst ?? 0),
    invoiceIgst: Number(g.invoiceIgst ?? 0),
    invoiceGst: Number(g.invoiceGst ?? 0),
    billGst: Number(g.billGst ?? 0),
    billTaxable: Number(g.billTaxable ?? 0),
    billTotal: Number(g.billTotal ?? 0),
    creditNoteGst: Number(g.creditNoteGst ?? 0),
    debitNoteGst: Number(g.debitNoteGst ?? 0),
    b2bCount: Number(g.b2bCount ?? b2bCount),
    b2cCount: Number(g.b2cCount ?? b2cCount),
    missingHsnLines: Number(g.missingHsnLines ?? 0),
    rateWise: Array.isArray(g.rateWise) ? g.rateWise : [],
    hsnSummary: Array.isArray(g.hsnSummary) ? g.hsnSummary : [],
    invoices,
    bills: Array.isArray(g.bills) ? g.bills : [],
    creditNotes,
    debitNotes,
  };
}

export async function getGstHandoffPackDetail(
  companyId: string,
  packId: string,
  opts: { auditorUserId?: string },
) {
  const pack = await prisma.gstHandoffPack.findFirst({ where: { id: packId, companyId } });
  if (!pack) throw ApiError.notFound('Pack not found');

  if (opts.auditorUserId) {
    const membership = await prisma.auditorMembership.findUnique({
      where: { userId_companyId: { userId: opts.auditorUserId, companyId } },
    });
    if (!membership?.isActive) throw ApiError.forbidden('Not an auditor on this shop');
    if (pack.status === GstHandoffStatus.DRAFT) throw ApiError.notFound('Pack not found');
  }

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { inventoryVertical: true, inventoryProfile: true },
  });
  const taxCode = getGstTaxCodeLabels(company?.inventoryVertical, company?.inventoryProfile);

  type PackSlices = Awaited<ReturnType<typeof buildPackSlices>>;

  // Prefer immutable snapshot after send; always refresh manual entries.
  if (pack.snapshot && pack.status !== GstHandoffStatus.DRAFT) {
    const snap = pack.snapshot as Partial<PackSlices> & {
      taxCode?: { short: string; field: string; missing: string };
      openingCashBalance?: number;
      bankClosing?: number;
      pnl?: Awaited<ReturnType<typeof buildPackPeriodPnL>>;
      balanceSheet?: Awaited<ReturnType<typeof buildPackBalanceSheet>>;
      groups?: ReturnType<typeof buildGroupsAnalysis>;
    };
    const manualEntries = await prisma.auditorManualEntry.findMany({
      where: { packId },
      orderBy: { entryDate: 'asc' },
      select: {
        id: true,
        entryType: true,
        entryDate: true,
        amount: true,
        narration: true,
        createdBy: { select: { name: true } },
        createdAt: true,
      },
    });
    const snapTax = snap.taxCode ?? taxCode;
    const opening =
      snap.openingCashBalance != null
        ? Number(snap.openingCashBalance)
        : pack.openingCashBalance == null
          ? null
          : Number(pack.openingCashBalance);
    const bankIn = Number(snap.bankIn ?? 0);
    const bankOut = Number(snap.bankOut ?? 0);
    const bankNet = Number(snap.bankNet ?? bankIn - bankOut);
    const bankClosing =
      snap.bankClosing != null
        ? Number(snap.bankClosing)
        : opening == null
          ? bankNet
          : Number((opening + bankIn - bankOut).toFixed(2));
    const bank = snap.bank ?? [];
    const journals = snap.journals ?? [];
    const periodStart = pack.periodStart.toISOString().slice(0, 10);
    const periodEnd = pack.periodEnd.toISOString().slice(0, 10);
    const [pnl, balanceSheet] = await Promise.all([
      snap.pnl
        ? Promise.resolve(snap.pnl)
        : buildPackPeriodPnL(companyId, periodStart, periodEnd),
      snap.balanceSheet
        ? Promise.resolve(snap.balanceSheet)
        : buildPackBalanceSheet(companyId, periodEnd, bankClosing),
    ]);
    const groups = snap.groups ?? buildGroupsAnalysis(journals, bank);
    return {
      ...serializePack(pack),
      bank,
      journals,
      gst: normalizePackGst(snap.gst),
      openingCashBalance: opening,
      bankIn,
      bankOut,
      bankNet,
      bankClosing,
      bankTotal: bankClosing,
      suggestedOpeningCashBalance: null,
      taxCode: snapTax,
      bankByMode: groupBankByPaymentMode(bank),
      pnl,
      balanceSheet,
      groups,
      manualEntries: manualEntries.map((m) => ({
        id: m.id,
        entryType: m.entryType,
        entryDate: m.entryDate.toISOString().slice(0, 10),
        amount: m.amount == null ? null : Number(m.amount),
        narration: m.narration,
        createdByName: m.createdBy.name,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  }

  const slices = await buildPackSlices(companyId, packId, pack.periodStart, pack.periodEnd);
  const opening =
    pack.openingCashBalance == null ? null : Number(pack.openingCashBalance);
  const suggested =
    pack.status === GstHandoffStatus.DRAFT
      ? await suggestOpeningCashBalance(companyId, pack.periodStart)
      : null;
  const bankClosing =
    opening == null
      ? slices.bankNet
      : Number((opening + slices.bankIn - slices.bankOut).toFixed(2));
  const periodStart = pack.periodStart.toISOString().slice(0, 10);
  const periodEnd = pack.periodEnd.toISOString().slice(0, 10);
  const [pnl, balanceSheet] = await Promise.all([
    buildPackPeriodPnL(companyId, periodStart, periodEnd),
    buildPackBalanceSheet(companyId, periodEnd, bankClosing),
  ]);
  const groups = buildGroupsAnalysis(slices.journals, slices.bank);
  return {
    ...serializePack(pack),
    bank: slices.bank,
    journals: slices.journals,
    gst: slices.gst,
    manualEntries: slices.manualEntries,
    openingCashBalance: opening,
    bankIn: slices.bankIn,
    bankOut: slices.bankOut,
    bankNet: slices.bankNet,
    bankClosing,
    bankTotal: bankClosing,
    suggestedOpeningCashBalance: suggested,
    taxCode,
    bankByMode: groupBankByPaymentMode(slices.bank),
    pnl,
    balanceSheet,
    groups,
  };
}

export type GstPackExportFormat =
  | 'gstr1-json'
  | 'csv'
  | 'xlsx'
  | 'bank-xlsx'
  | 'pnl-xlsx'
  | 'books-xlsx';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Export pack as GSTR-1 JSON/Excel/CSV zip or books workbooks. */
export async function exportGstHandoffPack(
  companyId: string,
  packId: string,
  opts: { auditorUserId?: string; format: GstPackExportFormat },
): Promise<{ filename: string; contentType: string; body: string | Buffer }> {
  const detail = await getGstHandoffPackDetail(companyId, packId, {
    auditorUserId: opts.auditorUserId,
  });
  if (detail.status === 'DRAFT') {
    throw ApiError.badRequest('Send the pack before exporting');
  }
  const company = await prisma.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { gstin: true, name: true, state: true },
  });
  const packGst = normalizePackGst(detail.gst);
  // GSTR-1 builders: GST tax invoices only (never Bill of Supply / NON_GST),
  // even when the owner opted Non-GST into the books slice.
  const gstr1Invoices = packGst.invoices.filter((inv) => inv.taxMode !== 'NON_GST');
  const gstr1Gst = {
    invoices: gstr1Invoices,
    creditNotes: packGst.creditNotes.map((n) => ({
      number: n.number,
      date: n.date,
      partyName: n.partyName,
      partyGstin: n.partyGstin,
      partyState: (n as { partyState?: string | null }).partyState ?? null,
      taxable: n.taxable,
      total: n.total,
      gst: n.gst,
      cgst: n.cgst,
      sgst: n.sgst,
      igst: n.igst,
      lines: n.lines,
    })),
    debitNotes: [] as typeof packGst.debitNotes,
  };
  const label = detail.label.replace(/[^\w.-]+/g, '_');
  const supplierStateCode = resolveStateCode(company.state, company.gstin);

  if (opts.format === 'gstr1-json') {
    const gstin = company.gstin?.trim();
    if (!gstin) {
      throw ApiError.badRequest('Add your company GSTIN in settings before exporting GSTR-1 JSON');
    }
    const json = buildGstr1OfflineJson({
      gstin,
      periodEnd: detail.periodEnd,
      gst: gstr1Gst,
      supplierStateCode,
    });
    return {
      filename: `gstr1-${label}.json`,
      contentType: 'application/json',
      body: JSON.stringify(json, null, 2),
    };
  }

  if (opts.format === 'xlsx') {
    const body = await buildGstr1OfflineExcel({
      gst: gstr1Gst,
      periodEnd: detail.periodEnd,
      supplierStateCode,
      label: detail.label,
    });
    return {
      filename: `gstr1-${label}.xlsx`,
      contentType: XLSX_MIME,
      body,
    };
  }

  if (opts.format === 'csv') {
    const files = buildGstr1OfflineSectionFiles({
      gst: gstr1Gst,
      periodEnd: detail.periodEnd,
      supplierStateCode,
    });
    const zip = await zipSectionFiles(files);
    return {
      filename: `gstr1-offline-${label}.zip`,
      contentType: 'application/zip',
      body: zip,
    };
  }

  const pnl =
    detail.pnl ??
    (await buildPackPeriodPnL(companyId, detail.periodStart, detail.periodEnd));
  const balanceSheet =
    detail.balanceSheet ??
    (await buildPackBalanceSheet(companyId, detail.periodEnd, detail.bankClosing ?? null));
  const groups =
    detail.groups ?? buildGroupsAnalysis(detail.journals, detail.bank);

  if (opts.format === 'bank-xlsx') {
    const body = await buildBankOnlyExcel({
      label: detail.label,
      periodStart: detail.periodStart,
      periodEnd: detail.periodEnd,
      openingCashBalance: detail.openingCashBalance ?? null,
      bankClosing: detail.bankClosing ?? null,
      bankIn: detail.bankIn ?? 0,
      bankOut: detail.bankOut ?? 0,
      bank: detail.bank,
    });
    return { filename: `bank-${label}.xlsx`, contentType: XLSX_MIME, body };
  }

  if (opts.format === 'pnl-xlsx') {
    const body = await buildPnLOnlyExcel(pnl, detail.label);
    return { filename: `pnl-${label}.xlsx`, contentType: XLSX_MIME, body };
  }

  const body = await buildPackBooksExcel({
    label: detail.label,
    periodStart: detail.periodStart,
    periodEnd: detail.periodEnd,
    openingCashBalance: detail.openingCashBalance ?? null,
    bankClosing: detail.bankClosing ?? null,
    bankIn: detail.bankIn ?? 0,
    bankOut: detail.bankOut ?? 0,
    bank: detail.bank,
    pnl,
    balanceSheet,
    groups,
  });
  return { filename: `books-${label}.xlsx`, contentType: XLSX_MIME, body };
}

export async function updatePackStatus(
  companyId: string,
  packId: string,
  userId: string,
  input: UpdateGstHandoffPackStatusInput,
) {
  const pack = await prisma.gstHandoffPack.findFirst({ where: { id: packId, companyId } });
  if (!pack) throw ApiError.notFound('Pack not found');
  const membership = await prisma.auditorMembership.findUnique({
    where: { userId_companyId: { userId, companyId } },
  });
  if (!membership?.isActive) throw ApiError.forbidden('Not an auditor on this shop');
  if (pack.status === GstHandoffStatus.DRAFT) throw ApiError.badRequest('Pack has not been sent');

  const updated = await prisma.gstHandoffPack.update({
    where: { id: packId },
    data: {
      status: input.status,
      filedAt: input.status === 'FILED' ? new Date() : pack.filedAt,
    },
  });
  return serializePack(updated);
}

export async function addManualEntry(
  companyId: string,
  packId: string,
  userId: string,
  input: AuditorManualEntryInput,
) {
  const pack = await prisma.gstHandoffPack.findFirst({ where: { id: packId, companyId } });
  if (!pack) throw ApiError.notFound('Pack not found');
  if (pack.status === GstHandoffStatus.DRAFT) throw ApiError.badRequest('Pack has not been sent');
  const membership = await prisma.auditorMembership.findUnique({
    where: { userId_companyId: { userId, companyId } },
  });
  if (!membership?.isActive) throw ApiError.forbidden('Not an auditor on this shop');

  const row = await prisma.auditorManualEntry.create({
    data: {
      packId,
      companyId,
      createdById: userId,
      entryType: input.entryType,
      entryDate: new Date(`${input.entryDate}T00:00:00.000Z`),
      amount: input.amount ?? null,
      narration: input.narration,
    },
  });
  return {
    id: row.id,
    entryType: row.entryType,
    entryDate: row.entryDate.toISOString().slice(0, 10),
    amount: row.amount == null ? null : Number(row.amount),
    narration: row.narration,
  };
}

function serializePack(pack: PackRow | Omit<PackRow, 'snapshot'>) {
  return {
    id: pack.id,
    companyId: pack.companyId,
    periodStart: pack.periodStart.toISOString().slice(0, 10),
    periodEnd: pack.periodEnd.toISOString().slice(0, 10),
    label: pack.label,
    status: pack.status,
    notes: pack.notes,
    openingCashBalance:
      pack.openingCashBalance == null ? null : Number(pack.openingCashBalance),
    sentAt: pack.sentAt?.toISOString() ?? null,
    filedAt: pack.filedAt?.toISOString() ?? null,
    createdAt: pack.createdAt.toISOString(),
    hasSnapshot: 'snapshot' in pack ? Boolean(pack.snapshot) : false,
  };
}
