/**
 * BuildFlow - Sales order + delivery challan service
 * (INVENTORY_HORIZONTAL_PLATFORM Phase 2.1).
 *
 * Optional formal path: SalesOrder (DRAFT → CONFIRMED → DELIVERED → INVOICED)
 * → DeliveryChallan (DRAFT → DISPATCHED → DELIVERED) → Invoice (reuses the
 * existing invoice service for multi-line GST). Stock is moved OUT on dispatch.
 * The Issue → draft Invoice shortcut stays unchanged for small shops.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { logger } from '../config/logger';
import { nextSequentialNumber } from '../lib/id-generator';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import { getOrCreateProjectStockLocation } from './procurement.service';
import {
  createInvoice,
  sendInvoice,
  recordPayment,
  backfillStockIssueSalesOrders,
  recalculateDraftInvoiceTotals,
} from './invoice.service';
import { notifyLowStock, notifySalesOrderDispatchProgress } from './inventory-alerts.service';
import { resolveEffectiveRates } from './price-list.service';
import { loadUnitFactors, unitFactorKey, toBaseQty } from './company-unit.service';
import { applyDispatchStockOut, markSalesOrdersDeliveredIfComplete } from './dispatch-stock.helper';
import { attachDispatchedChallanToTrip } from './delivery-run.service';
import { syncSalesOrderStatusAfterInvoicing } from './sales-order-invoice.sync';
import { acceptInboundOrder } from './inbound-order.service';
import {
  ensureMailroomDraftInvoiceForSalesOrder,
  isInternalPoInboxChannel,
  linkDraftSalesOrderToPoInbox,
} from './internal-po-mailroom.service';
import type {
  CreateSalesOrderInput,
  CreateScheduledSaleInput,
  CreateDeliveryChallanInput,
  CreateInvoiceFromSalesOrderInput,
  CreateInvoiceFromChallanInput,
  RecordChallanReturnInput,
  Role,
} from '@buildflow/shared';
import { todayDateOnly, parseDateOnlyToDate, dateOnlyFromDate } from '@buildflow/shared';

/** Marker stored in SalesOrder.notes for orders created by checkout "delivery later". */
export const SCHEDULED_SALE_MARKER = 'SCHEDULED_SALE';

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

async function resolveDefaultProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('Sales orders are not available on this plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

function withLinesInclude(opts?: { includeChallanInvoice?: boolean }) {
  const challanLines =
    opts?.includeChallanInvoice === false
      ? { lines: true as const }
      : {
          lines: true as const,
          invoice: { select: { id: true, invoiceNumber: true, status: true } },
        };
  return {
    lines: true,
    deliveryChallans: {
      include: challanLines,
    },
  };
}

export async function listSalesOrders(companyId: string, userId: string, role: string) {
  const company = await prisma.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { subscriptionPlan: true },
  });
  const projectId = await resolveDefaultProject(companyId, userId, role);
  try {
    await backfillStockIssueSalesOrders(companyId, projectId);
  } catch (err) {
    logger.warn('backfillStockIssueSalesOrders failed; listing sales orders anyway', {
      companyId,
      error: String(err),
    });
  }
  const where =
    company.subscriptionPlan === 'INVENTORY'
      ? { companyId }
      : { companyId, projectId };
  return prisma.salesOrder.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    // Omit nested challan→invoice on list: works before invoice_shipment_link migrate deploy.
    include: withLinesInclude({ includeChallanInvoice: false }),
  });
}

export async function getSalesOrder(companyId: string, userId: string, role: string, id: string) {
  await resolveDefaultProject(companyId, userId, role);
  const so = await prisma.salesOrder.findFirst({
    where: { id, companyId },
    include: withLinesInclude(),
  });
  if (!so) throw ApiError.notFound('Sales order not found');
  return so;
}

export async function createSalesOrder(
  companyId: string,
  userId: string,
  role: string,
  input: CreateSalesOrderInput & { linkPoInbox?: boolean },
  opts?: {
    source?: 'MANUAL' | 'B2B_APP' | 'WHATSAPP' | 'EMAIL' | 'UPLOAD';
    buyerUserId?: string;
    /** Skip project-access check for buyer-app orders (buyer is not a company User). */
    skipProjectAccess?: boolean;
    initialStatus?: 'DRAFT' | 'CONFIRMED';
  },
) {
  const projectId = opts?.skipProjectAccess
    ? await getDefaultProjectId(companyId)
    : await resolveDefaultProject(companyId, userId, role);
  if (!projectId) throw ApiError.forbidden('Sales orders are not available on this plan.');

  let customerName = input.customerName.trim();
  if (input.customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: input.customerId, companyId },
      select: { id: true, name: true },
    });
    if (!customer) throw ApiError.notFound('Customer not found');
    customerName = customer.name;
  }

  const resources = await prisma.resource.findMany({
    where: { id: { in: input.lines.map((l) => l.resourceId) }, companyId },
    select: { id: true, name: true, unit: true },
  });
  const byId = new Map(resources.map((r) => [r.id, r]));

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 9.1): when a line has no explicit rate,
  // resolve the customer price-list override (customer → company default → catalog).
  const effectiveRates = await resolveEffectiveRates(
    companyId,
    input.customerId ?? null,
    input.lines.filter((l) => l.rate <= 0).map((l) => l.resourceId),
  );

  let subtotal = 0;
  let gstAmount = 0;
  const lines = input.lines.map((l) => {
    const r = byId.get(l.resourceId);
    if (!r) {
      throw ApiError.badRequest('One or more lines use catalogue items that are not in your item master.');
    }
    const rate = l.rate > 0 ? l.rate : effectiveRates.get(l.resourceId) ?? 0;
    const amount = round2(l.quantity * rate);
    const gstRate = l.gstRate ?? 18;
    subtotal += amount;
    gstAmount += round2(amount * (gstRate / 100));
    return {
      resourceId: l.resourceId,
      itemName: r.name,
      unit: l.unit || r.unit,
      quantity: l.quantity,
      rate,
      amount,
      gstRate,
      deliveredQty: 0,
    };
  });
  const total = round2(subtotal + gstAmount);
  const { linkPoInbox: _linkPoInbox, ...orderInput } = input;

  const so = await prisma.salesOrder.create({
    data: {
      companyId,
      projectId,
      soNumber: await nextSequentialNumber(companyId, 'so'),
      customerId: input.customerId ?? null,
      customerName,
      status: opts?.initialStatus ?? 'DRAFT',
      source: opts?.source ?? 'MANUAL',
      buyerUserId: opts?.buyerUserId ?? null,
      orderDate: orderInput.orderDate,
      expectedDelivery: orderInput.expectedDelivery ?? null,
      notes: orderInput.notes?.trim() || null,
      subtotal,
      gstAmount,
      total,
      createdBy: opts?.skipProjectAccess ? null : userId,
      lines: { create: lines },
    },
    include: withLinesInclude(),
  });

  if (input.linkPoInbox) {
    await linkDraftSalesOrderToPoInbox(companyId, userId, role, {
      channel: 'MANUAL',
      salesOrderId: so.id,
    }).catch((err) => {
      logger.warn('linkDraftSalesOrderToPoInbox failed', { error: String(err), salesOrderId: so.id });
    });
  }

  return so;
}

/** Sales dashboard aggregates for manufacturer (all sources + B2B split). */
export async function getSalesDashboard(companyId: string, userId: string, role: string) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const orders = await prisma.salesOrder.findMany({
    where: { companyId, projectId, status: { not: 'CANCELLED' } },
    select: {
      id: true,
      soNumber: true,
      customerName: true,
      status: true,
      source: true,
      total: true,
      createdAt: true,
      shippedAt: true,
      trackingRef: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  const sum = (rows: typeof orders) =>
    round2(rows.reduce((acc, o) => acc + Number(o.total), 0));
  const b2b = orders.filter((o) => o.source === 'B2B_APP');
  const byStatus = (status: string) => orders.filter((o) => o.status === status);
  return {
    totals: {
      orderCount: orders.length,
      orderValue: sum(orders),
      b2bOrderCount: b2b.length,
      b2bOrderValue: sum(b2b),
      draftCount: byStatus('DRAFT').length,
      confirmedCount: byStatus('CONFIRMED').length,
      deliveredCount: byStatus('DELIVERED').length,
      invoicedCount: byStatus('INVOICED').length,
    },
    recent: orders.slice(0, 20),
  };
}

export async function updateSalesOrderStatus(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  action: 'confirm' | 'cancel',
  opts: CancelAdvanceOpts = {},
) {
  const so = await getSalesOrder(companyId, userId, role, id);
  if (action === 'confirm') {
    if (so.status !== 'DRAFT') throw ApiError.badRequest('Only draft sales orders can be confirmed');

    let linkedInbound = await prisma.inboundOrderMessage.findFirst({
      where: {
        companyId,
        salesOrderId: id,
        channel: { in: ['QUOTE', 'MANUAL'] },
        status: { notIn: ['REJECTED'] },
      },
      select: { id: true, channel: true, status: true },
    });

    if (!linkedInbound) {
      const quote = await prisma.quote.findFirst({
        where: { companyId, salesOrderId: id },
        select: { id: true, quoteNumber: true },
      });
      if (quote) {
        await linkDraftSalesOrderToPoInbox(companyId, userId, role, {
          channel: 'QUOTE',
          salesOrderId: id,
          quoteId: quote.id,
          quoteNumber: quote.quoteNumber,
        }).catch((err) => {
          logger.warn('linkDraftSalesOrderToPoInbox on confirm failed', { error: String(err), salesOrderId: id });
        });
        linkedInbound = await prisma.inboundOrderMessage.findFirst({
          where: {
            companyId,
            salesOrderId: id,
            channel: { in: ['QUOTE', 'MANUAL'] },
            status: { notIn: ['REJECTED'] },
          },
          select: { id: true, channel: true, status: true },
        });
      }
    }

    if (linkedInbound && isInternalPoInboxChannel(linkedInbound.channel)) {
      if (linkedInbound.status !== 'ACCEPTED') {
        await acceptInboundOrder(companyId, userId, role, linkedInbound.id);
      } else {
        await prisma.salesOrder.updateMany({
          where: { id, companyId, status: 'DRAFT' },
          data: { status: 'CONFIRMED' },
        });
      }
      await ensureMailroomDraftInvoiceForSalesOrder(companyId, id);
      return getSalesOrder(companyId, userId, role, id);
    }

    return prisma.salesOrder.update({ where: { id }, data: { status: 'CONFIRMED' }, include: withLinesInclude() });
  }
  if (so.status === 'INVOICED' || so.status === 'CANCELLED') {
    throw ApiError.badRequest('This sales order cannot be cancelled');
  }
  if (so.notes?.includes(SCHEDULED_SALE_MARKER)) {
    return cancelScheduledOrder(companyId, userId, so, opts);
  }
  if (so.status === 'DRAFT' && opts.removeLinkedInboundPo !== false) {
    await prisma.inboundOrderMessage.deleteMany({
      where: { companyId, salesOrderId: id },
    });
  }
  return prisma.salesOrder.update({ where: { id }, data: { status: 'CANCELLED' }, include: withLinesInclude() });
}

export interface CancelAdvanceOpts {
  /** true = advance handed back to the customer; false = advance kept. */
  advanceRefunded?: boolean;
  refundMethod?: 'CASH' | 'UPI' | 'BANK';
  /** When cancelling a draft SO (sales UI), drop linked customer PO inbox rows. Inbound reject/delete pass false. */
  removeLinkedInboundPo?: boolean;
}

export async function listDeliveryChallans(companyId: string, userId: string, role: string) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  return prisma.deliveryChallan.findMany({
    where: { companyId, projectId },
    orderBy: { createdAt: 'desc' },
    include: {
      lines: true,
      salesOrder: { select: { id: true, soNumber: true } },
      deliveryRun: { select: { id: true, runNumber: true, runDate: true } },
      deliveryRunVehicle: {
        select: {
          id: true,
          code: true,
          label: true,
          driverName: true,
          transportMode: true,
          transporterName: true,
          fleetVehicle: { select: { id: true, registrationNumber: true, displayName: true } },
        },
      },
      invoice: { select: { id: true, invoiceNumber: true, status: true } },
    },
  });
}

export async function createDeliveryChallan(
  companyId: string,
  userId: string,
  role: string,
  input: CreateDeliveryChallanInput,
) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const so = await prisma.salesOrder.findFirst({
    where: { id: input.salesOrderId, companyId, projectId },
    include: { lines: true },
  });
  if (!so) throw ApiError.notFound('Sales order not found');
  if (so.status !== 'CONFIRMED') throw ApiError.badRequest('Sales order must be confirmed before creating a challan');

  const existingDraft = await prisma.deliveryChallan.findFirst({
    where: { salesOrderId: so.id, companyId, projectId, status: 'DRAFT' },
  });
  if (existingDraft) {
    throw ApiError.badRequest(
      `Sales order already has draft delivery challan ${existingDraft.dcNumber}. Please dispatch or edit it before creating a new one.`,
    );
  }

  const lines = so.lines
    .map((l) => {
      const remaining = Number(l.quantity) - Number(l.deliveredQty);
      const requested = input.lines?.find((x) => x.salesOrderLineId === l.id);
      const qty = requested ? Number(requested.quantity) : remaining;
      if (qty <= 0) return null;
      if (qty > remaining + 0.0001) {
        throw ApiError.badRequest(
          `Challan quantity for ${l.itemName} exceeds undelivered qty (remaining ${remaining}).`,
        );
      }
      return {
        salesOrderLineId: l.id,
        resourceId: l.resourceId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: qty,
        rate: Number(l.rate),
        // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.3): per-line batch, else the
        // challan-wide batch code (lite), else null.
        batchCode: requested?.batchCode ?? input.batchCode ?? null,
      };
    })
    .filter((l): l is NonNullable<typeof l> => l !== null);

  if (lines.length === 0) throw ApiError.badRequest('No undelivered quantities remain on this sales order');

  return prisma.deliveryChallan.create({
    data: {
      companyId,
      projectId,
      dcNumber: await nextSequentialNumber(companyId, 'dc'),
      salesOrderId: so.id,
      customerId: so.customerId,
      customerName: so.customerName,
      status: 'DRAFT',
      notes: input.notes?.trim() || null,
      createdBy: userId,
      lines: { create: lines },
    },
    include: { lines: true },
  });
}
export async function dispatchDeliveryChallan(
  companyId: string,
  userId: string,
  role: string,
  dcId: string,
  opts?: { locationId?: string },
) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const dc = await prisma.deliveryChallan.findFirst({
    where: { id: dcId, companyId, projectId },
    include: { lines: true },
  });
  if (!dc) throw ApiError.notFound('Delivery challan not found');
  if (dc.status !== 'DRAFT') throw ApiError.badRequest('Only draft challans can be dispatched');

  const updated = await prisma.$transaction(async (tx) => {
    const location = await getOrCreateProjectStockLocation(companyId, projectId, tx, {
      locationId: opts?.locationId,
    });
    await applyDispatchStockOut(tx, {
      companyId,
      locationId: location.id,
      referenceType: 'DELIVERY_CHALLAN',
      referenceId: dc.id,
      referenceLabel: `Dispatch ${dc.dcNumber}`,
      lines: dc.lines.map((line) => ({
        resourceId: line.resourceId,
        itemName: line.itemName,
        unit: line.unit,
        quantity: Number(line.quantity),
        salesOrderLineId: line.salesOrderLineId,
        batchCode: line.batchCode,
      })),
    });
    const trip = await attachDispatchedChallanToTrip(tx, companyId, projectId, userId, dc);
    const dispatched = await tx.deliveryChallan.update({
      where: { id: dc.id },
      data: {
        status: 'DISPATCHED',
        dispatchedAt: new Date(),
        deliveryRunId: trip.deliveryRunId,
        deliveryRunVehicleId: trip.deliveryRunVehicleId,
      },
      include: { lines: true },
    });
    if (dc.salesOrderId) {
      await markSalesOrdersDeliveredIfComplete(tx, [dc.salesOrderId]);
      const { attachCheckoutMailroomInvoiceMovements } = await import('./invoice.service');
      await attachCheckoutMailroomInvoiceMovements(tx, companyId, dc.salesOrderId, dc.id);
    }
    return dispatched;
  });

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.5): low-stock alert after dispatch
  // pushes any item below its reorder point (inventory only, non-fatal).
  try {
    const resourceIds = dc.lines.map((l) => l.resourceId);
    const [resources, balances] = await Promise.all([
      prisma.resource.findMany({
        where: { id: { in: resourceIds }, companyId },
        select: { id: true, name: true, unit: true, reorderPoint: true },
      }),
      prisma.stockBalance.findMany({
        where: { location: { companyId, projectId }, resourceId: { in: resourceIds } },
        select: { resourceId: true, quantity: true },
      }),
    ]);
    const onHand = new Map<string, number>();
    for (const b of balances) {
      onHand.set(b.resourceId, (onHand.get(b.resourceId) ?? 0) + Number(b.quantity));
    }
    void notifyLowStock(
      companyId,
      resources.map((r) => ({
        resourceId: r.id,
        name: r.name,
        unit: r.unit,
        onHand: onHand.get(r.id) ?? 0,
        reorderPoint: Number(r.reorderPoint ?? 0),
      })),
    ).catch((err) => logger.warn('Low-stock notify failed (non-fatal)', { error: String(err) }));
  } catch (err) {
    logger.warn('Dispatch low-stock check failed (non-fatal)', { error: String(err), dcId });
  }

  if (updated.salesOrderId) {
    void notifySalesOrderDispatchProgress(companyId, updated.salesOrderId).catch((err) =>
      logger.warn('Partial dispatch notify failed (non-fatal)', { error: String(err), dcId }),
    );
  }

  return { ...updated, draftInvoiceId: null as string | null };
}

export async function deliverDeliveryChallan(companyId: string, userId: string, role: string, dcId: string) {
  await resolveDefaultProject(companyId, userId, role);
  const dc = await prisma.deliveryChallan.findFirst({ where: { id: dcId, companyId } });
  if (!dc) throw ApiError.notFound('Delivery challan not found');
  if (dc.status !== 'DISPATCHED') throw ApiError.badRequest('Only dispatched challans can be delivered');
  return prisma.$transaction(async (tx) => {
    const updated = await tx.deliveryChallan.update({
      where: { id: dcId },
      data: { status: 'DELIVERED', deliveredAt: new Date() },
      include: { lines: true },
    });
    if (dc.deliveryRunId) {
      const challans = await tx.deliveryChallan.findMany({
        where: { deliveryRunId: dc.deliveryRunId, companyId },
        select: { status: true },
      });
      if (challans.length > 0 && challans.every((c) => c.status === 'DELIVERED')) {
        await tx.deliveryRun.update({
          where: { id: dc.deliveryRunId },
          data: { status: 'DELIVERED', updatedAt: new Date() },
        });
      }
    }
    return updated;
  });
}

/**
 * Records on-site return / unconsumed buffer items against a dispatched delivery challan
 * before final invoicing. Restocks items to warehouse (Stock IN) and decrements delivered quantities.
 */
export async function recordChallanReturn(
  companyId: string,
  userId: string,
  role: string,
  dcId: string,
  input: RecordChallanReturnInput,
) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const dc = await prisma.deliveryChallan.findFirst({
    where: { id: dcId, companyId, projectId },
    include: { lines: true, salesOrder: { include: { lines: true } } },
  });
  if (!dc) throw ApiError.notFound('Delivery challan not found');
  if (dc.status !== 'DISPATCHED' && dc.status !== 'DELIVERED') {
    throw ApiError.badRequest('Returns can only be recorded for dispatched or delivered challans');
  }

  return prisma.$transaction(async (tx) => {
    const location = await getOrCreateProjectStockLocation(companyId, projectId, tx, {
      locationId: input.locationId,
    });

    for (const retLine of input.lines) {
      const dcLine = dc.lines.find((l) => l.resourceId === retLine.resourceId);
      if (!dcLine) {
        throw ApiError.badRequest(`Item not found on delivery challan ${dc.dcNumber}`);
      }
      const returnQty = Number(retLine.quantity);
      if (returnQty <= 0) continue;
      if (returnQty > Number(dcLine.quantity)) {
        throw ApiError.badRequest(
          `Cannot return ${returnQty} of ${dcLine.itemName}; only ${dcLine.quantity} was dispatched on this challan.`,
        );
      }

      // Restock to warehouse if GOOD
      const returnKind = retLine.returnKind ?? 'GOOD';
      if (returnKind === 'GOOD') {
        await tx.stockBalance.upsert({
          where: { locationId_resourceId: { locationId: location.id, resourceId: retLine.resourceId } },
          create: { locationId: location.id, resourceId: retLine.resourceId, quantity: returnQty },
          update: { quantity: { increment: returnQty } },
        });
        const res = await tx.resource.findUnique({
          where: { id: retLine.resourceId },
          select: { avgCost: true, name: true, unit: true },
        });
        await tx.stockMovement.create({
          data: {
            locationId: location.id,
            resourceId: retLine.resourceId,
            quantity: returnQty,
            type: 'IN',
            referenceType: 'DELIVERY_CHALLAN',
            referenceId: dc.id,
            notes: `Challan return ${dc.dcNumber} (${retLine.reason ?? 'Unconsumed on-site return'})`,
            unitCost: Number(res?.avgCost ?? 0),
            inventoryValue: Math.round(Number(res?.avgCost ?? 0) * returnQty * 100) / 100,
          },
        });
      }

      // Decrement DC line qty
      const newDcQty = Number(dcLine.quantity) - returnQty;
      await tx.deliveryChallanLine.update({
        where: { id: dcLine.id },
        data: { quantity: newDcQty },
      });

      // Decrement SO line deliveredQty
      if (dcLine.salesOrderLineId) {
        await tx.salesOrderLine.update({
          where: { id: dcLine.salesOrderLineId },
          data: { deliveredQty: { decrement: returnQty } },
        });
      }
    }

    const draftInv = await tx.invoice.findFirst({
      where: { companyId, deliveryChallanId: dc.id, status: 'DRAFT' },
      include: { lineItems: true },
    });
    if (draftInv) {
      const updatedDcLines = await tx.deliveryChallanLine.findMany({
        where: { deliveryChallanId: dc.id },
      });
      for (const dcL of updatedDcLines) {
        const invLine = draftInv.lineItems.find(
          (il) =>
            (dcL.salesOrderLineId && il.salesOrderLineId === dcL.salesOrderLineId) ||
            il.resourceId === dcL.resourceId,
        );
        if (invLine) {
          const netQty = Number(dcL.quantity);
          if (netQty > 0) {
            await tx.invoiceLineItem.update({
              where: { id: invLine.id },
              data: {
                quantity: netQty,
                amount: Math.round(netQty * Number(invLine.rate) * 100) / 100,
              },
            });
          } else {
            await tx.invoiceLineItem.delete({ where: { id: invLine.id } });
          }
        }
      }
      await recalculateDraftInvoiceTotals(tx, companyId, draftInv.id);
    }

    return tx.deliveryChallan.findUnique({
      where: { id: dc.id },
      include: { lines: true },
    });
  });
}

type ChallanInvoiceTaxInput = CreateInvoiceFromChallanInput &
  Partial<CreateInvoiceFromSalesOrderInput>;

async function buildChallanInvoiceLineItems(
  dc: {
    lines: Array<{
      salesOrderLineId: string | null;
      resourceId: string;
      itemName: string;
      unit: string;
      quantity: { toString(): string } | number;
      rate: { toString(): string } | number;
    }>;
  },
  soLines: Array<{ id: string; resourceId: string; gstRate: { toString(): string } | number }>,
) {
  const soLineById = new Map(soLines.map((l) => [l.id, l]));
  return dc.lines
    .map((dcL) => {
      const sol = dcL.salesOrderLineId
        ? soLineById.get(dcL.salesOrderLineId)
        : soLines.find((l) => l.resourceId === dcL.resourceId);
      const qty = Number(dcL.quantity);
      if (qty <= 0) return null;
      return {
        description: dcL.itemName,
        quantity: qty,
        unit: dcL.unit,
        rate: Number(dcL.rate),
        gstRate: Number(sol?.gstRate ?? 0),
        resourceId: dcL.resourceId,
        salesOrderLineId: dcL.salesOrderLineId ?? sol?.id,
      };
    })
    .filter((l): l is NonNullable<typeof l> => Boolean(l));
}

export async function createInvoiceFromDeliveryChallan(
  companyId: string,
  userId: string,
  role: string,
  deliveryChallanId: string,
  input: ChallanInvoiceTaxInput = {},
) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const dc = await prisma.deliveryChallan.findFirst({
    where: { id: deliveryChallanId, companyId, projectId },
    include: {
      lines: true,
      salesOrder: { include: { lines: true } },
    },
  });
  if (!dc) throw ApiError.notFound('Delivery challan not found');
  if (dc.status !== 'DISPATCHED' && dc.status !== 'DELIVERED') {
    throw ApiError.badRequest('Only dispatched or delivered challans can be invoiced');
  }
  if (!dc.salesOrderId || !dc.salesOrder) {
    throw ApiError.badRequest('Challan must be linked to a sales order');
  }
  const so = dc.salesOrder;
  if (so.status === 'CANCELLED' || so.status === 'DRAFT') {
    throw ApiError.badRequest('Sales order must be confirmed before invoicing');
  }

  const existing = await prisma.invoice.findFirst({
    where: { deliveryChallanId: dc.id },
    select: { id: true, invoiceNumber: true },
  });
  if (existing) {
    throw ApiError.badRequest(`Challan ${dc.dcNumber} already has invoice ${existing.invoiceNumber}`);
  }

  const lineItems = await buildChallanInvoiceLineItems(dc, so.lines);
  if (lineItems.length === 0) {
    throw ApiError.badRequest('No quantities left on this challan to invoice');
  }

  const customer = so.customerId
    ? await prisma.customer.findUnique({
        where: { id: so.customerId },
        select: { phone: true, billingAddress: true, gstin: true },
      })
    : null;

  const today = parseDateOnlyToDate(todayDateOnly());
  const invoice = await createInvoice(companyId, userId, role, {
    projectId,
    invoiceNumber: input.invoiceNumber ?? '',
    customerId: so.customerId ?? undefined,
    salesOrderId: so.id,
    deliveryChallanId: dc.id,
    deliveryRunId: dc.deliveryRunId ?? undefined,
    clientName: so.customerName,
    clientGstin: customer?.gstin ?? undefined,
    clientPhone: customer?.phone ?? undefined,
    clientAddress: customer?.billingAddress ?? undefined,
    invoiceDate: today,
    dueDate: input.dueDate ?? new Date(today.getTime() + 15 * 86400000),
    gstRate: input.gstRate ?? 18,
    taxMode: input.taxMode === 'NON_GST' ? 'NON_GST' : 'GST',
    cgstRate: input.cgstRate,
    sgstRate: input.sgstRate,
    tdsEnabled: false,
    tdsRate: 0,
    invoiceType: 'STANDARD',
    retentionPct: 0,
    notes: input.notes ?? `Shipment ${dc.dcNumber}`,
    lineItems,
  });

  await prisma.$transaction(async (tx) => {
    await syncSalesOrderStatusAfterInvoicing(tx, so.id);
  });

  return invoice;
}

export async function updateDeliveryChallanTentativeDelivery(
  companyId: string,
  userId: string,
  role: string,
  deliveryChallanId: string,
  tentativeDeliveryAt: Date | null,
) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const dc = await prisma.deliveryChallan.findFirst({
    where: { id: deliveryChallanId, companyId, projectId },
  });
  if (!dc) throw ApiError.notFound('Delivery challan not found');
  if (dc.status === 'CANCELLED' || dc.status === 'DRAFT') {
    throw ApiError.badRequest('Tentative reach time applies to dispatched deliveries');
  }
  return prisma.deliveryChallan.update({
    where: { id: dc.id },
    data: { tentativeDeliveryAt },
    include: {
      lines: true,
      salesOrder: { select: { id: true, soNumber: true } },
      deliveryRun: { select: { id: true, runNumber: true, runDate: true } },
      deliveryRunVehicle: {
        select: {
          id: true,
          code: true,
          label: true,
          driverName: true,
          transportMode: true,
          transporterName: true,
          fleetVehicle: { select: { id: true, registrationNumber: true, displayName: true } },
        },
      },
      invoice: { select: { id: true, invoiceNumber: true, status: true } },
    },
  });
}

export async function createInvoiceFromSalesOrder(
  companyId: string,
  userId: string,
  role: string,
  input: CreateInvoiceFromSalesOrderInput,
) {
  if (!input.salesOrderId) throw ApiError.badRequest('salesOrderId is required');
  if (input.deliveryChallanId) {
    return createInvoiceFromDeliveryChallan(companyId, userId, role, input.deliveryChallanId, input);
  }
  throw ApiError.badRequest(
    'Invoice one shipment at a time: use POST /delivery-challans/:id/invoice or pass deliveryChallanId',
  );
}


/* ------------------------------------------------------------------ */
/* Scheduled deliveries (checkout "delivery later")                    */
/* ------------------------------------------------------------------ */

const scheduleInclude = {
  lines: true,
  customer: { select: { phone: true, billingAddress: true } },
  invoices: {
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      total: true,
      paidAmount: true,
      taxMode: true,
      clientPhone: true,
      clientAddress: true,
    },
    orderBy: { invoiceDate: 'asc' as const },
  },
} satisfies Prisma.SalesOrderInclude;

type ScheduledOrderRow = Prisma.SalesOrderGetPayload<{ include: typeof scheduleInclude }>;

function serializeScheduledOrder(so: ScheduledOrderRow, today: string) {
  const invoice = so.invoices[0] ?? null;
  const expected = so.expectedDelivery ? dateOnlyFromDate(so.expectedDelivery) : null;
  const invoiceTotal = invoice ? Number(invoice.total) : Number(so.total);
  const paid = invoice ? Number(invoice.paidAmount) : 0;
  return {
    id: so.id,
    soNumber: so.soNumber,
    customerName: so.customerName,
    customerPhone: invoice?.clientPhone ?? so.customer?.phone ?? null,
    customerAddress: invoice?.clientAddress ?? so.customer?.billingAddress ?? null,
    status: so.status,
    source: so.source,
    expectedDelivery: expected,
    orderDate: dateOnlyFromDate(so.orderDate),
    notes: so.notes,
    isScheduledSale: !!so.notes?.includes(SCHEDULED_SALE_MARKER),
    subtotal: Number(so.subtotal),
    gstAmount: Number(so.gstAmount),
    total: Number(so.total),
    isOverdue: so.status === 'CONFIRMED' && expected != null && expected < today,
    lines: so.lines.map((l) => ({
      id: l.id,
      resourceId: l.resourceId,
      itemName: l.itemName,
      unit: l.unit,
      quantity: Number(l.quantity),
      rate: Number(l.rate),
      amount: Number(l.amount),
      gstRate: Number(l.gstRate),
      deliveredQty: Number(l.deliveredQty),
    })),
    invoice: invoice
      ? {
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          status: invoice.status,
          taxMode: invoice.taxMode,
          total: invoiceTotal,
          paidAmount: paid,
          balance: round2(Math.max(0, invoiceTotal - paid)),
        }
      : null,
  };
}

async function rollbackScheduledSale(soId: string, invoiceId?: string | null) {
  if (invoiceId) {
    await prisma.invoice.delete({ where: { id: invoiceId } }).catch((err) =>
      logger.warn('Scheduled sale rollback: invoice delete failed', { error: String(err), invoiceId }),
    );
  }
  await prisma.salesOrder.delete({ where: { id: soId } }).catch((err) =>
    logger.warn('Scheduled sale rollback: sales order delete failed', { error: String(err), soId }),
  );
}

/**
 * Checkout with "delivery later": CONFIRMED sales order + invoice dated the
 * delivery day (+ optional advance). Stock is NOT deducted - it leaves when the
 * order is fulfilled (dispatch).
 */
export async function createScheduledSale(
  companyId: string,
  userId: string,
  role: string,
  input: CreateScheduledSaleInput,
) {
  const projectId = await resolveDefaultProject(companyId, userId, role);

  if (input.deliveryDate < todayDateOnly()) {
    throw ApiError.badRequest('Delivery date cannot be in the past');
  }
  const deliveryDate = parseDateOnlyToDate(input.deliveryDate);

  const company = await prisma.company.findFirst({
    where: { id: companyId },
    select: { gstin: true, state: true },
  });
  if (!company) throw ApiError.notFound('Company not found');
  const hasGst = !!company.gstin?.trim();
  let taxMode: 'GST' | 'NON_GST' = input.taxMode ?? (hasGst ? 'GST' : 'NON_GST');
  if (taxMode === 'GST' && !hasGst) taxMode = 'NON_GST';

  let customerName = input.customerName?.trim() ?? '';
  let customerPhone = input.customerPhone?.trim() || undefined;
  let customerAddress = input.customerAddress?.trim() || undefined;
  let customerGstin: string | undefined;
  if (input.customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: input.customerId, companyId },
      select: { name: true, phone: true, billingAddress: true, gstin: true },
    });
    if (!customer) throw ApiError.notFound('Customer not found');
    customerName = customerName || customer.name;
    customerPhone = customerPhone || customer.phone || undefined;
    customerAddress = customerAddress || customer.billingAddress || undefined;
    customerGstin = customer.gstin ?? undefined;
  }
  if (!customerName) customerName = customerPhone ? `Customer ${customerPhone}` : 'Customer';

  const resources = await prisma.resource.findMany({
    where: { id: { in: input.lines.map((l) => l.resourceId) }, companyId },
    select: { id: true, name: true, unit: true, rate: true, gstRate: true, hsnSacCode: true },
  });
  const byId = new Map(resources.map((r) => [r.id, r]));
  const fallbackRates = await resolveEffectiveRates(
    companyId,
    input.customerId ?? null,
    input.lines.filter((l) => l.unitPrice == null).map((l) => l.resourceId),
  );

  const soLines = input.lines.map((l) => {
    const r = byId.get(l.resourceId);
    if (!r) throw ApiError.notFound('Resource not found');
    const rate =
      l.unitPrice != null ? Number(l.unitPrice) : (fallbackRates.get(l.resourceId) ?? Number(r.rate)) || 0;
    const gstRate = taxMode === 'NON_GST' ? 0 : Number(r.gstRate) || 18;
    return {
      resourceId: l.resourceId,
      quantity: l.quantity,
      unit: l.unit?.trim() || r.unit,
      rate,
      gstRate,
      name: r.name,
      hsnSacCode: r.hsnSacCode ?? undefined,
    };
  });

  const notes = [SCHEDULED_SALE_MARKER, input.notes?.trim()].filter(Boolean).join(' · ');
  const so = await createSalesOrder(
    companyId,
    userId,
    role,
    {
      customerId: input.customerId,
      customerName,
      orderDate: parseDateOnlyToDate(todayDateOnly()),
      expectedDelivery: deliveryDate,
      notes,
      lines: soLines.map((l) => ({
        resourceId: l.resourceId,
        quantity: l.quantity,
        unit: l.unit,
        rate: l.rate,
        gstRate: l.gstRate,
      })),
    } as CreateSalesOrderInput,
    { initialStatus: 'CONFIRMED' },
  );

  let invoiceId: string | null = null;
  try {
    const invoice = await createInvoice(companyId, userId, role, {
      projectId,
      invoiceNumber: undefined,
      customerId: input.customerId,
      salesOrderId: so.id,
      clientName: customerName,
      clientGstin: customerGstin,
      clientState: company.state ?? undefined,
      clientPhone: customerPhone,
      clientAddress: customerAddress,
      invoiceDate: deliveryDate,
      dueDate: deliveryDate,
      gstRate: taxMode === 'NON_GST' ? 0 : (soLines[0]?.gstRate ?? 0),
      taxMode,
      cgstRate: taxMode === 'GST' ? input.cgstRate : null,
      sgstRate: taxMode === 'GST' ? input.sgstRate : null,
      tdsEnabled: false,
      tdsRate: 0,
      invoiceType: 'STANDARD',
      retentionPct: 0,
      notes: `Scheduled delivery ${input.deliveryDate}${input.notes?.trim() ? ` · ${input.notes.trim()}` : ''}`,
      lineItems: soLines.map((l) => ({
        resourceId: l.resourceId,
        description: l.name,
        quantity: l.quantity,
        unit: l.unit,
        rate: l.rate,
        gstRate: l.gstRate,
        hsnSacCode: l.hsnSacCode,
      })),
    } as never);
    invoiceId = invoice.id;
    const invoiceTotal = Number(invoice.total);

    // Keep SO totals identical to the invoice (invoice service owns GST maths).
    await prisma.salesOrder.update({
      where: { id: so.id },
      data: {
        subtotal: Number(invoice.subtotal),
        gstAmount: Number(invoice.gstAmount),
        total: invoiceTotal,
      },
    });

    const advance = round2(input.advanceAmount ?? 0);
    let advancePaid = 0;
    if (advance > 0) {
      if (advance > invoiceTotal + 0.001) {
        throw ApiError.badRequest(
          `Advance Rs ${advance.toFixed(2)} cannot exceed the order total Rs ${invoiceTotal.toFixed(2)}`,
        );
      }
      // recordPayment rejects DRAFT invoices: issue the invoice, then collect.
      const access = { userId, role: role as Role };
      await sendInvoice(companyId, invoice.id, access);
      await recordPayment(
        companyId,
        userId,
        invoice.id,
        {
          amount: advance,
          method: input.advanceMethod ?? 'CASH',
          paymentDate: new Date(),
          reference: `Advance ${so.soNumber}`,
        },
        access,
      );
      advancePaid = advance;
    }

    const full = await prisma.salesOrder.findFirstOrThrow({
      where: { id: so.id },
      include: scheduleInclude,
    });
    return {
      ...serializeScheduledOrder(full, todayDateOnly()),
      advancePaid,
      balanceDue: round2(Math.max(0, invoiceTotal - advancePaid)),
    };
  } catch (err) {
    await rollbackScheduledSale(so.id, invoiceId);
    throw err;
  }
}

/** Scheduled orders with a delivery date inside [from, to] (inclusive, YYYY-MM-DD). */
export async function listScheduledOrders(
  companyId: string,
  userId: string,
  role: string,
  range: { from: string; to: string },
) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  if (range.to < range.from) throw ApiError.badRequest('"to" must be on or after "from"');
  const rows = await prisma.salesOrder.findMany({
    where: {
      companyId,
      projectId,
      status: { in: ['CONFIRMED', 'DELIVERED', 'INVOICED'] },
      expectedDelivery: { gte: parseDateOnlyToDate(range.from), lte: parseDateOnlyToDate(range.to) },
    },
    include: scheduleInclude,
    orderBy: [{ expectedDelivery: 'asc' }, { createdAt: 'asc' }],
    take: 500,
  });
  const today = todayDateOnly();
  return { today, orders: rows.map((r) => serializeScheduledOrder(r, today)) };
}

/** Pending deliveries: overdue first, then today and later. For the dashboard. */
export async function getUpcomingDeliveries(
  companyId: string,
  userId: string,
  role: string,
  limit = 30,
) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const today = todayDateOnly();
  const todayDate = parseDateOnlyToDate(today);
  const base = {
    companyId,
    projectId,
    status: 'CONFIRMED' as const,
    expectedDelivery: { not: null },
  };
  const [rows, totalCount, overdueCount] = await Promise.all([
    prisma.salesOrder.findMany({
      where: base,
      include: scheduleInclude,
      orderBy: [{ expectedDelivery: 'asc' }, { createdAt: 'asc' }],
      take: Math.min(Math.max(limit, 1), 100),
    }),
    prisma.salesOrder.count({ where: base }),
    prisma.salesOrder.count({ where: { ...base, expectedDelivery: { lt: todayDate } } }),
  ]);
  return {
    today,
    totalCount,
    overdueCount,
    orders: rows.map((r) => serializeScheduledOrder(r, today)),
  };
}

/** Undelivered quantity (base units) committed to confirmed orders, per resource. */
export async function getCommittedQuantities(companyId: string, userId: string, role: string) {
  const projectId = await resolveDefaultProject(companyId, userId, role);
  const lines = await prisma.salesOrderLine.findMany({
    where: { salesOrder: { companyId, projectId, status: 'CONFIRMED' } },
    select: { resourceId: true, unit: true, quantity: true, deliveredQty: true },
  });
  const factors = await loadUnitFactors(
    companyId,
    lines.map((l) => ({ resourceId: l.resourceId, unit: l.unit })),
  );
  const committed: Record<string, number> = {};
  for (const l of lines) {
    const remaining = Number(l.quantity) - Number(l.deliveredQty);
    if (remaining <= 0) continue;
    const factor = factors.get(unitFactorKey(l.resourceId, l.unit)) ?? 1;
    committed[l.resourceId] = round3(
      (committed[l.resourceId] ?? 0) + toBaseQty(remaining, factor),
    );
  }
  return { committed };
}

function round3(n: number) {
  return Math.round(n * 1000) / 1000;
}

/**
 * Delivery day: create + dispatch + deliver a challan for everything still
 * undelivered. Dispatch moves stock OUT (FEFO) and links the invoice created at
 * order time (no duplicate invoice).
 */
export async function fulfillScheduledOrder(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  opts?: { locationId?: string },
) {
  const so = await getSalesOrder(companyId, userId, role, id);
  if (so.status !== 'CONFIRMED') {
    throw ApiError.badRequest('Only confirmed orders can be delivered');
  }

  const existingDraft = await prisma.deliveryChallan.findFirst({
    where: { salesOrderId: id, companyId, status: 'DRAFT' },
    select: { id: true },
  });
  let challanId = existingDraft?.id ?? null;
  let createdHere = false;
  if (!challanId) {
    const dc = await createDeliveryChallan(companyId, userId, role, { salesOrderId: id } as never);
    challanId = dc.id;
    createdHere = true;
  }

  try {
    await dispatchDeliveryChallan(companyId, userId, role, challanId, {
      locationId: opts?.locationId,
    });
  } catch (err) {
    // Don't leave a stray draft challan behind when stock is short.
    if (createdHere) {
      await prisma.deliveryChallan.delete({ where: { id: challanId } }).catch(() => undefined);
    }
    throw err;
  }
  await deliverDeliveryChallan(companyId, userId, role, challanId);

  const preInvoice = so.notes?.includes(SCHEDULED_SALE_MARKER)
    ? await prisma.invoice.findFirst({
        where: { companyId, salesOrderId: id },
        select: { id: true },
        orderBy: { invoiceDate: 'asc' },
      })
    : null;
  if (preInvoice) {
    await prisma.$transaction(async (tx) => {
      await syncSalesOrderStatusAfterInvoicing(tx, id);
    });
  }

  return {
    salesOrderId: id,
    challanId,
    invoiceId: preInvoice?.id ?? null,
  };
}

/** Move a scheduled order (and its invoice dates) to a new delivery date. */
export async function rescheduleSalesOrder(
  companyId: string,
  userId: string,
  role: string,
  id: string,
  deliveryDate: string,
) {
  const so = await getSalesOrder(companyId, userId, role, id);
  if (so.status !== 'CONFIRMED') {
    throw ApiError.badRequest('Only confirmed orders can be rescheduled');
  }
  if (deliveryDate < todayDateOnly()) {
    throw ApiError.badRequest('Delivery date cannot be in the past');
  }
  const date = parseDateOnlyToDate(deliveryDate);
  await prisma.$transaction(async (tx) => {
    // New date gets its own "due in 2 days" reminder.
    await tx.salesOrder.update({
      where: { id },
      data: { expectedDelivery: date, deliveryReminderSentAt: null },
    });
    if (so.notes?.includes(SCHEDULED_SALE_MARKER)) {
      await tx.invoice.updateMany({
        where: { companyId, salesOrderId: id },
        data: { invoiceDate: date, dueDate: date },
      });
    }
  });
  const full = await prisma.salesOrder.findFirstOrThrow({ where: { id }, include: scheduleInclude });
  return serializeScheduledOrder(full, todayDateOnly());
}

/**
 * Cancel a scheduled order. Blocked once goods have left (use a sales return).
 *
 * No advance: the unissued draft invoice is removed.
 * Advance taken: the caller must say whether it was refunded. Either way the
 * order is cancelled and the (never delivered) invoice is removed:
 *  - refunded: cash-book OUT entry + journal reversal (Dr AR, Cr Bank/Cash)
 *  - kept:     advance stays as income (Dr AR, Cr Other Income)
 * The original collection entry is retyped to ADJUSTMENT so it no longer counts
 * as an invoice collection. A note on the order keeps the record.
 */
async function cancelScheduledOrder(
  companyId: string,
  userId: string,
  so: { id: string; projectId: string; soNumber: string; customerId: string | null; notes: string | null },
  opts: CancelAdvanceOpts,
) {
  const [lines, invoices] = await Promise.all([
    prisma.salesOrderLine.findMany({ where: { salesOrderId: so.id }, select: { deliveredQty: true } }),
    prisma.invoice.findMany({
      where: { companyId, salesOrderId: so.id },
      select: { id: true, status: true, paidAmount: true },
    }),
  ]);
  if (lines.some((l) => Number(l.deliveredQty) > 0)) {
    throw ApiError.badRequest('Goods were already delivered for this order - record a sales return instead.');
  }

  const advance = round2(invoices.reduce((s, i) => s + Number(i.paidAmount), 0));
  if (advance > 0 && opts.advanceRefunded === undefined) {
    throw ApiError.badRequest(
      `An advance of Rs ${advance.toFixed(2)} was collected. Say whether it was refunded to the customer.`,
    );
  }
  const refunded = advance > 0 && opts.advanceRefunded === true;
  const method = opts.refundMethod ?? 'CASH';
  const today = parseDateOnlyToDate(todayDateOnly());

  return prisma.$transaction(async (tx) => {
    if (advance > 0) {
      const company = await tx.company.findFirst({
        where: { id: companyId },
        select: { subscriptionPlan: true },
      });
      if (company?.subscriptionPlan === 'INVENTORY') {
        // Original collection(s): no longer an invoice collection.
        await tx.inventoryCashBookEntry.updateMany({
          where: {
            companyId,
            invoiceId: { in: invoices.map((i) => i.id) },
            entryType: 'SALE_COLLECTION',
            direction: 'IN',
          },
          data: {
            entryType: 'ADJUSTMENT',
            invoiceId: null,
            description: refunded
              ? `Advance received (refunded) - cancelled ${so.soNumber}`
              : `Advance kept - cancelled ${so.soNumber}`,
          },
        });
        if (refunded) {
          await tx.inventoryCashBookEntry.create({
            data: {
              companyId,
              entryDate: today,
              direction: 'OUT',
              entryType: 'ADJUSTMENT',
              paymentMode: method,
              amount: advance,
              description: `Advance refunded - cancelled ${so.soNumber}`,
              reference: so.soNumber,
              customerId: so.customerId,
              recordedBy: userId,
            },
          });
        }
      }
      await tx.journalEntry.create({
        data: {
          companyId,
          projectId: so.projectId,
          entryDate: today,
          description: refunded
            ? `Advance refunded for cancelled order ${so.soNumber}`
            : `Advance kept for cancelled order ${so.soNumber}`,
          reference: so.soNumber,
          debitAccount: 'Accounts Receivable',
          creditAccount: refunded ? 'Bank/Cash' : 'Other Income',
          amount: advance,
          createdBy: userId,
        },
      });
    }

    // The invoice never turned into a sale: remove the advance-carrying invoice
    // and any unissued draft.
    const removeIds = invoices
      .filter((i) => i.status === 'DRAFT' || Number(i.paidAmount) > 0)
      .map((i) => i.id);
    if (removeIds.length > 0) {
      await tx.invoice.deleteMany({ where: { id: { in: removeIds }, companyId } });
    }

    const stamp = todayDateOnly();
    const line =
      advance === 0
        ? null
        : refunded
          ? `Cancelled ${stamp}: advance Rs ${advance.toFixed(2)} refunded via ${method}`
          : `Cancelled ${stamp}: advance Rs ${advance.toFixed(2)} kept (non-refundable)`;
    return tx.salesOrder.update({
      where: { id: so.id },
      data: { status: 'CANCELLED', ...(line ? { notes: [so.notes, line].filter(Boolean).join(' · ') } : {}) },
      include: withLinesInclude(),
    });
  });
}
