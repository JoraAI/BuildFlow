/**
 * Quote / manual SO → PO inbox (DRAFT) → Sales confirm → mailroom OPEN + draft invoice.
 */
import { prisma } from '../../lib/prisma';
import { CHECKOUT_MAILROOM_NOTES_MARKER, todayDateOnly } from '@buildflow/shared';
import { authGet, authPost, registerInventoryAndLogin } from './test-helpers';

const INBOUND = '/api/inventory/inbound-orders';
const TX = '/api/inventory/transactions';

async function assertEnterpriseSchema(): Promise<void> {
  const rows = await prisma.$queryRaw<Array<{ ready: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'resources' AND column_name = 'generic_name'
    ) AS ready
  `;
  if (!rows[0]?.ready) {
    throw new Error('buildflow_test missing enterprise IM schema — run db migrate on test DB');
  }
}

describe('Quote and manual SO PO mailroom (integration)', () => {
  const suffix = `qmp${Date.now().toString().slice(-7)}`;
  const today = todayDateOnly();

  let token: string;
  let companyId: string;
  let projectId: string;
  let resourceId: string;
  let locationBalanceBefore: number;

  beforeAll(async () => {
    await assertEnterpriseSchema();
    const reg = await registerInventoryAndLogin({
      suffix,
      companyName: `Quote Manual PO ${suffix}`,
      vertical: 'WHOLESALER',
    });
    token = reg.token;
    companyId = reg.companyId;
    projectId = reg.defaultProjectId;

    const item = await authPost(token, '/api/resources', {
      name: `Quote item ${suffix}`,
      type: 'MATERIAL',
      unit: 'NOS',
      rate: 90,
      costPrice: 45,
      distributorRate: 90,
      customerRate: 90,
    });
    expect(item.status).toBe(201);
    resourceId = item.body.data.id as string;

    await authPost(token, '/api/inventory/stock/quick-receipt', {
      vendorName: 'Vendor',
      invoiceNumber: `GRN-QM-${suffix}`,
      receivedDate: today,
      lines: [{ resourceId, quantity: 20, unitCost: 45 }],
    });

    const bal = await prisma.stockBalance.findFirst({
      where: { resourceId, location: { companyId, projectId } },
    });
    locationBalanceBefore = Number(bal?.quantity ?? 0);
  });

  it('quote convert links PO inbox; confirm creates mailroom card and draft invoice without stock OUT', async () => {
    const quote = await authPost(token, '/api/inventory/quotes', {
      customerName: 'Quote customer',
      quoteDate: today,
      lines: [{ resourceId, quantity: 2, unit: 'NOS', rate: 90 }],
    });
    expect(quote.status).toBe(201);
    const quoteId = quote.body.data.id as string;

    await authPost(token, `/api/inventory/quotes/${quoteId}/action`, { action: 'send' });
    await authPost(token, `/api/inventory/quotes/${quoteId}/action`, { action: 'accept' });

    const convert = await authPost(token, `/api/inventory/quotes/${quoteId}/sales-order`);
    expect(convert.status).toBe(201);
    const salesOrderId = convert.body.data.salesOrder.id as string;

    const soBefore = await prisma.salesOrder.findFirst({ where: { id: salesOrderId, companyId } });
    expect(soBefore?.status).toBe('DRAFT');

    const inbound = await prisma.inboundOrderMessage.findFirst({
      where: { companyId, salesOrderId, channel: 'QUOTE' },
    });
    expect(inbound?.status).toBe('NEEDS_REVIEW');

    const inboxList = await authGet(token, INBOUND);
    expect(inboxList.status).toBe(200);
    expect((inboxList.body.data as Array<{ id: string }>).some((r) => r.id === inbound!.id)).toBe(true);

    const confirm = await authPost(token, `${TX}/sales-orders/${salesOrderId}/action`, { action: 'confirm' });
    expect(confirm.status).toBe(200);
    expect(confirm.body.data.status).toBe('CONFIRMED');

    const inboundAfter = await prisma.inboundOrderMessage.findFirst({ where: { id: inbound!.id } });
    expect(inboundAfter?.status).toBe('ACCEPTED');

    const lines = await prisma.salesOrderLine.findMany({ where: { salesOrderId } });
    expect(lines.every((l) => l.mailroomLane === 'OPEN')).toBe(true);

    const inv = await prisma.invoice.findFirst({
      where: { companyId, salesOrderId, notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER } },
    });
    expect(inv?.status).toBe('DRAFT');
    expect(inv?.stockMovementId).toBeNull();

    const balAfter = await prisma.stockBalance.findFirst({
      where: { resourceId, location: { companyId, projectId } },
    });
    expect(Number(balAfter?.quantity)).toBe(locationBalanceBefore);

    const board = await authGet(token, `${INBOUND}/mailroom-board?singlePage=true`);
    expect(board.status).toBe(200);
    const openCard = (board.body.data.openPos as Array<{ salesOrderId: string }>).find(
      (c) => c.salesOrderId === salesOrderId,
    );
    expect(openCard).toBeTruthy();
  });

  it('repairs CONFIRMED quote SO missing accepted inbound when mailroom board loads', async () => {
    const quote = await authPost(token, '/api/inventory/quotes', {
      customerName: 'Repair customer',
      quoteDate: today,
      lines: [{ resourceId, quantity: 1, unit: 'NOS', rate: 90 }],
    });
    expect(quote.status).toBe(201);
    const quoteId = quote.body.data.id as string;
    await authPost(token, `/api/inventory/quotes/${quoteId}/action`, { action: 'send' });
    await authPost(token, `/api/inventory/quotes/${quoteId}/action`, { action: 'accept' });
    const convert = await authPost(token, `/api/inventory/quotes/${quoteId}/sales-order`);
    const salesOrderId = convert.body.data.salesOrder.id as string;
    await prisma.inboundOrderMessage.deleteMany({ where: { companyId, salesOrderId } });
    await prisma.salesOrder.update({
      where: { id: salesOrderId },
      data: { status: 'CONFIRMED' },
    });

    const board = await authGet(token, `${INBOUND}/mailroom-board?singlePage=true`);
    expect(board.status).toBe(200);
    const openCard = (board.body.data.openPos as Array<{ salesOrderId: string }>).find(
      (c) => c.salesOrderId === salesOrderId,
    );
    expect(openCard).toBeTruthy();

    const inbound = await prisma.inboundOrderMessage.findFirst({
      where: { companyId, salesOrderId, channel: 'QUOTE' },
    });
    expect(inbound?.status).toBe('ACCEPTED');
  });

  it('manual SO with linkPoInbox follows same confirm path', async () => {
    const create = await authPost(token, `${TX}/sales-orders`, {
      customerName: 'Manual PO customer',
      orderDate: today,
      linkPoInbox: true,
      lines: [{ resourceId, quantity: 1, unit: 'NOS', rate: 90 }],
    });
    expect(create.status).toBe(201);
    const salesOrderId = create.body.data.id as string;

    const inbound = await prisma.inboundOrderMessage.findFirst({
      where: { companyId, salesOrderId, channel: 'MANUAL' },
    });
    expect(inbound).toBeTruthy();

    const confirm = await authPost(token, `${TX}/sales-orders/${salesOrderId}/action`, { action: 'confirm' });
    expect(confirm.status).toBe(200);

    const inv = await prisma.invoice.findFirst({
      where: { companyId, salesOrderId, notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER } },
    });
    expect(inv?.id).toBeTruthy();
  });
});