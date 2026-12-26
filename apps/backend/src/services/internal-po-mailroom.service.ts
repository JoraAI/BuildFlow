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
        quantity: Number(l.quantity),
        unit: l.unit,
        unitPrice: Number(l.rate),
      })),
    });
  });
}