/**
 * Enterprise IM — counter checkout queues a CONFIRMED sales order on the mailroom
 * board (OPEN / To be dispatched) without posting stock OUT until dispatch.
 */
import { randomUUID } from 'crypto';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { resolveEffectiveRates } from './price-list.service';
import { nextSequentialNumberTx } from '../lib/id-generator';
import { createDraftInvoiceForCheckoutMailroom } from './invoice.service';
import type { IssueStockInput } from '@buildflow/shared';
import { CHECKOUT_MAILROOM_NOTES_MARKER, businessDateFromInstant } from '@buildflow/shared';
import { ensureMailroomLinesOnAccept } from './inbound-mailroom.service';

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export type ConfirmCheckoutMailroomResult = {
  salesOrderId: string;
  soNumber: string;
  draftInvoiceId: string;
};

export async function confirmCheckoutMailroomSale(
  companyId: string,
  userId: string,
  role: string,
  projectId: string,
  input: IssueStockInput,
): Promise<ConfirmCheckoutMailroomResult> {
  await assertProjectAccess(companyId, userId, role as never, projectId);

  const rawLines =
    input.lines && input.lines.length > 0
      ? input.lines
      : [
          {
            resourceId: input.resourceId!,
            quantity: input.quantity!,
            unit: undefined as string | undefined,
            unitPrice: input.unitPrice,
          },
        ];

  const seen = new Set<string>();
  for (const l of rawLines) {
    if (seen.has(l.resourceId)) {
      throw ApiError.badRequest('Each material can be issued only once per request.');
    }
    seen.add(l.resourceId);
  }

  const resources = await prisma.resource.findMany({
    where: { id: { in: rawLines.map((l) => l.resourceId) }, companyId },
    select: { id: true, name: true, unit: true, rate: true, gstRate: true },
  });
  const resourceById = new Map(resources.map((r) => [r.id, r]));
  for (const l of rawLines) {
    if (!resourceById.has(l.resourceId)) throw ApiError.notFound('Resource not found');
  }

  const customerName = (input.customerName ?? '').trim() || 'Walk-in customer';
  let linkedCustomerName = customerName;
  if (input.customerId) {
    const customer = await prisma.customer.findFirst({
      where: { id: input.customerId, companyId },
      select: { name: true },
    });
    if (!customer) throw ApiError.notFound('Customer not found');
    linkedCustomerName = customer.name;
  }

  const effectiveRates = await resolveEffectiveRates(
    companyId,
    input.customerId ?? null,
    rawLines.filter((l) => l.unitPrice == null).map((l) => l.resourceId),
  );

  const result = await prisma.$transaction(async (tx) => {
    let subtotal = 0;
    let gstAmount = 0;
    const soLines = rawLines.map((l) => {
      const resource = resourceById.get(l.resourceId)!;
      const rate =
        l.unitPrice != null && Number.isFinite(l.unitPrice)
          ? Number(l.unitPrice)
          : (effectiveRates.get(l.resourceId) ?? Number(resource.rate)) || 0;
      const amount = round2(l.quantity * rate);
      const gstRate = Number(resource.gstRate) || 18;
      subtotal += amount;
      gstAmount += round2(amount * (gstRate / 100));
      return {
        resourceId: l.resourceId,
        itemName: resource.name,
        unit: (l.unit?.trim() || resource.unit) as string,
        quantity: l.quantity,
        rate,
        amount,
        gstRate,
        deliveredQty: 0,
      };
    });
    const total = round2(subtotal + gstAmount);
    const noteParts = [CHECKOUT_MAILROOM_NOTES_MARKER, input.notes?.trim() || null].filter(Boolean);

    const so = await tx.salesOrder.create({
      data: {
        id: randomUUID(),
        companyId,
        projectId,
        soNumber: await nextSequentialNumberTx(tx, companyId, 'so'),
        customerId: input.customerId ?? null,
        customerName: linkedCustomerName,
        status: 'CONFIRMED',
        source: 'MANUAL',
        orderDate: businessDateFromInstant(),
        notes: noteParts.join(' · '),
        subtotal,
        gstAmount,
        total,
        createdBy: userId,
        lines: { create: soLines },
      },
      include: { lines: { select: { id: true, resourceId: true } } },
    });

    const draftInvoiceId = await createDraftInvoiceForCheckoutMailroom(tx, {
      companyId,
      projectId,
      salesOrderId: so.id,
      lines: rawLines.map((l) => {
        const sol = so.lines.find((row) => row.resourceId === l.resourceId);
        return {
          resourceId: l.resourceId,
          salesOrderLineId: sol?.id,
          quantity: l.quantity,
          unit: l.unit ?? resourceById.get(l.resourceId)?.unit,
          unitPrice: l.unitPrice,
        };
      }),
      customerId: input.customerId,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerAddress: input.customerAddress,
      notes: input.notes,
      taxMode: input.taxMode,
      cgstRate: input.cgstRate,
      sgstRate: input.sgstRate,
    });

    return { salesOrderId: so.id, soNumber: so.soNumber, draftInvoiceId };
  });
  await ensureMailroomLinesOnAccept(companyId, result.salesOrderId, new Date());
  return result;
}