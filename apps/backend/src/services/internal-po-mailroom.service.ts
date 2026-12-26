/**
 * Enterprise IM — quotes and manual sales orders linked to PO inbox, finalized on Sales confirm
 * (same mailroom + draft-invoice path as counter checkout, without stock OUT at confirm).
 */
import { randomUUID } from 'crypto';
import type { InboundOrderChannel, Prisma } from '@prisma/client';
import { CHECKOUT_MAILROOM_NOTES_MARKER } from '@buildflow/shared';
import type { InboundOrderExtract } from '@buildflow/shared';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import {
  ensureMailroomLinesOnAccept,
  ensureSalesOrderDefaultShipBy,
} from './inbound-mailroom.service';
import { createDraftInvoiceForCheckoutMailroom } from './invoice.service';

export const INTERNAL_PO_INBOX_CHANNELS: InboundOrderChannel[] = ['QUOTE', 'MANUAL'];

export function isInternalPoInboxChannel(channel: InboundOrderChannel | string): boolean {
  return INTERNAL_PO_INBOX_CHANNELS.includes(channel as InboundOrderChannel);
}

async function resolveProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('This feature is not available on your plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

function buildExtractFromSalesOrder(so: {
  customerId: string | null;
  customerName: string;
  orderDate: Date;
  expectedDelivery: Date | null;
  notes: string | null;
  lines: Array<{
    resourceId: string | null;
    itemName: string;
    quantity: Prisma.Decimal | number;
    unit: string;
    rate: Prisma.Decimal | number;
    gstRate: Prisma.Decimal | number;
  }>;
}): InboundOrderExtract {
  return {
    customerId: so.customerId ?? undefined,
    customerName: so.customerName,
    orderDate: so.orderDate.toISOString().slice(0, 10),
    expectedDelivery: so.expectedDelivery ? so.expectedDelivery.toISOString().slice(0, 10) : undefined,
    notes: so.notes ?? undefined,
    confidence: 1,
    lines: so.lines.map((l) => ({
      description: l.itemName,
      quantity: Number(l.quantity),
      unit: l.unit,
      rate: Number(l.rate),
      gstRate: Number(l.gstRate),
      resourceId: l.resourceId ?? undefined,
      keep: true,
    })),
  };
}

/** Attach a DRAFT sales order to PO inbox (pre-mapped lines). Idempotent per SO / externalId. */
export async function linkDraftSalesOrderToPoInbox(
  companyId: string,
  userId: string,
  role: string,
  opts: {
    channel: 'QUOTE' | 'MANUAL';
    salesOrderId: string;
    quoteId?: string;
    quoteNumber?: string;
  },
) {
  await resolveProject(companyId, userId, role);

  const so = await prisma.salesOrder.findFirst({
    where: { id: opts.salesOrderId, companyId },
    include: { lines: true },
  });
  if (!so) throw ApiError.notFound('Sales order not found');
  if (so.status !== 'DRAFT') {
    throw ApiError.badRequest('Only draft sales orders can be linked to the PO inbox.');
  }
  if (so.lines.some((l) => !l.resourceId)) {
    throw ApiError.badRequest('All lines must be mapped to catalog items before linking to PO inbox.');
  }

  const externalId = opts.quoteId ? `quote:${opts.quoteId}` : `sales-order:${opts.salesOrderId}`;

  const existing = await prisma.inboundOrderMessage.findFirst({
    where: {
      companyId,
      OR: [
        { salesOrderId: opts.salesOrderId },
        { channel: opts.channel, externalId },
      ],
    },
  });
  if (existing) return existing;

  const extract = buildExtractFromSalesOrder(so);
  const subject = opts.quoteNumber
    ? `Quote ${opts.quoteNumber}`
    : `Sales order ${so.soNumber}`;

  return prisma.inboundOrderMessage.create({
    data: {
      id: randomUUID(),
      companyId,
      channel: opts.channel,
      externalId,
      subject,
      status: 'NEEDS_REVIEW',
      salesOrderId: opts.salesOrderId,
      receivedAt: new Date(),
      rawText: `Internal ${opts.channel.toLowerCase()} order — confirm in Sales or PO inbox.`,
      attachments: [],
      extractJson: extract as unknown as Prisma.InputJsonValue,
    },
  });
}

/** Draft checkout-style invoice for mailroom dispatch (no stock OUT yet). Idempotent. */
export async function ensureMailroomDraftInvoiceForSalesOrder(
  companyId: string,
  salesOrderId: string,
): Promise<string | null> {
  const so = await prisma.salesOrder.findFirst({
    where: { id: salesOrderId, companyId },
    include: { lines: true },
  });
  if (!so || so.status !== 'CONFIRMED') return null;

  const existing = await prisma.invoice.findFirst({
    where: {
      companyId,
      salesOrderId,
      stockMovementId: null,
      notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER },
    },
    select: { id: true },
  });
  if (existing) return existing.id;

  const lines = so.lines.filter((l) => l.resourceId);
  if (lines.length === 0) return null;

  return prisma.$transaction(async (tx) => {
    const again = await tx.invoice.findFirst({
      where: {
        companyId,
        salesOrderId,
        stockMovementId: null,
        notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER },
      },
      select: { id: true },
    });
    if (again) return again.id;

    return createDraftInvoiceForCheckoutMailroom(tx, {
      companyId,
      projectId: so.projectId,
      salesOrderId: so.id,
      customerId: so.customerId,
      customerName: so.customerName,
      notes: so.notes,
      lines: lines.map((l) => ({
        resourceId: l.resourceId!,
        salesOrderLineId: l.id,
        quantity: Number(l.quantity),
        unit: l.unit,
        unitPrice: Number(l.rate),
      })),
    });
  });
}

type SoWithLines = Prisma.SalesOrderGetPayload<{
  include: { lines: true; quote: { select: { id: true; quoteNumber: true } } };
}>;

async function upsertInternalInboundForSalesOrder(
  companyId: string,
  channel: 'QUOTE' | 'MANUAL',
  so: SoWithLines,
  opts: { quoteId?: string; quoteNumber?: string; targetStatus: 'NEEDS_REVIEW' | 'ACCEPTED' },
) {
  const externalId = opts.quoteId ? `quote:${opts.quoteId}` : `sales-order:${so.id}`;
  const extract = buildExtractFromSalesOrder(so);
  const subject =
    opts.quoteNumber != null
      ? `Quote ${opts.quoteNumber}`
      : `Sales order ${so.soNumber}`;

  const existing = await prisma.inboundOrderMessage.findFirst({
    where: {
      companyId,
      OR: [{ salesOrderId: so.id }, { channel, externalId }],
    },
  });

  if (existing) {
    if (existing.status !== opts.targetStatus && opts.targetStatus === 'ACCEPTED') {
      return prisma.inboundOrderMessage.update({
        where: { id: existing.id },
        data: {
          status: 'ACCEPTED',
          salesOrderId: so.id,
          extractJson: extract as unknown as Prisma.InputJsonValue,
        },
      });
    }
    return existing;
  }

  return prisma.inboundOrderMessage.create({
    data: {
      id: randomUUID(),
      companyId,
      channel,
      externalId,
      subject,
      status: opts.targetStatus,
      salesOrderId: so.id,
      receivedAt: so.orderDate ?? so.createdAt,
      rawText: `Internal ${channel.toLowerCase()} order — confirm in Sales or PO inbox.`,
      attachments: [],
      extractJson: extract as unknown as Prisma.InputJsonValue,
    },
  });
}

/** CONFIRMED quote/manual SO on mailroom lanes + draft invoice (idempotent). */
export async function ensureInternalPoMailroomFulfillment(
  companyId: string,
  salesOrderId: string,
): Promise<void> {
  const so = await prisma.salesOrder.findFirst({
    where: { id: salesOrderId, companyId },
    include: { lines: true, quote: { select: { id: true, quoteNumber: true } } },
  });
  if (!so || (so.status !== 'CONFIRMED' && so.status !== 'DELIVERED')) return;

  const channel: 'QUOTE' | 'MANUAL' | null = so.quote
    ? 'QUOTE'
    : (await prisma.inboundOrderMessage.findFirst({
          where: { companyId, salesOrderId, channel: 'MANUAL' },
        }))
      ? 'MANUAL'
      : null;

  if (!channel) return;

  const inbound = await upsertInternalInboundForSalesOrder(companyId, channel, so, {
    quoteId: so.quote?.id,
    quoteNumber: so.quote?.quoteNumber ?? undefined,
    targetStatus: 'ACCEPTED',
  });

  const receivedAt = inbound.receivedAt;
  await ensureSalesOrderDefaultShipBy(companyId, salesOrderId, receivedAt);
  await ensureMailroomLinesOnAccept(companyId, salesOrderId, receivedAt);
  await ensureMailroomDraftInvoiceForSalesOrder(companyId, salesOrderId);
}

/**
 * Heal quote/manual orders that were confirmed without a mailroom queue row
 * (e.g. deploy before migration, or confirm before inbox link).
 */
export async function repairInternalPoMailroomQueue(
  companyId: string,
  projectId: string,
  limit = 25,
): Promise<void> {
  const quoteLinked = await prisma.quote.findMany({
    where: {
      companyId,
      salesOrderId: { not: null },
      salesOrder: { projectId, status: { in: ['CONFIRMED', 'DELIVERED'] } },
    },
    take: limit,
    select: { salesOrderId: true },
  });

  for (const row of quoteLinked) {
    if (!row.salesOrderId) continue;
    const accepted = await prisma.inboundOrderMessage.findFirst({
      where: { companyId, salesOrderId: row.salesOrderId, status: 'ACCEPTED' },
    });
    if (!accepted) {
      await ensureInternalPoMailroomFulfillment(companyId, row.salesOrderId);
    }
  }

  const stuckInbound = await prisma.inboundOrderMessage.findMany({
    where: {
      companyId,
      channel: { in: INTERNAL_PO_INBOX_CHANNELS },
      status: { in: ['NEEDS_REVIEW', 'RECEIVED'] },
      salesOrder: { projectId, status: { in: ['CONFIRMED', 'DELIVERED'] } },
    },
    take: limit,
    select: { salesOrderId: true },
  });

  for (const row of stuckInbound) {
    if (!row.salesOrderId) continue;
    await ensureInternalPoMailroomFulfillment(companyId, row.salesOrderId);
  }
}