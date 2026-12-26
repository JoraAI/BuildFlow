/**
 * Quote / manual SO → PO inbox (DRAFT) → Sales confirm → mailroom OPEN + draft invoice.
 */
import { prisma } from '../../lib/prisma';
import { CHECKOUT_MAILROOM_NOTES_MARKER, todayDateOnly } from '@buildflow/shared';
import { authGet, authPatch, authPost, registerInventoryAndLogin } from './test-helpers';

const INBOUND = '/api/inventory/inbound-orders';
const TX = '/api/inventory/transactions';
const FLEET = '/api/inventory/fleet-vehicles';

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
  let resourceId2: string;
  let locationBalanceBefore: number;
  let fleetVehicleId: string;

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

    const item2 = await authPost(token, '/api/resources', {
      name: `Quote item B ${suffix}`,
      type: 'MATERIAL',
      unit: 'NOS',
      rate: 70,
      costPrice: 35,
      distributorRate: 70,
      customerRate: 70,
    });
    expect(item2.status).toBe(201);
    resourceId2 = item2.body.data.id as string;

    await authPost(token, '/api/inventory/stock/quick-receipt', {
      vendorName: 'Vendor',
      invoiceNumber: `GRN-QM-${suffix}`,
      receivedDate: today,
      lines: [
        { resourceId, quantity: 20, unitCost: 45 },
        { resourceId: resourceId2, quantity: 20, unitCost: 35 },
      ],
    });

    const bal = await prisma.stockBalance.findFirst({
      where: { resourceId, location: { companyId, projectId } },
    });
    locationBalanceBefore = Number(bal?.quantity ?? 0);

    const fleet = await authPost(token, FLEET, {
      registrationNumber: `KA01QMP${suffix.slice(-4)}`,
      displayName: `Van ${suffix}`,
      ownership: 'OWN',
    });
    expect(fleet.status).toBe(201);
    fleetVehicleId = fleet.body.data.id as string;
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

    const board = await authGet(
      token,
      `${INBOUND}/mailroom-board?singlePage=true&repairBoard=true`,
    );
    expect(board.status).toBe(200);
    const cards = [
      ...(board.body.data.openPos as Array<{ salesOrderId: string }>),
      ...(board.body.data.yetToDispatch as Array<{ salesOrderId: string }>),
    ];
    const openCard = cards.find((c) => c.salesOrderId === salesOrderId);
    expect(openCard).toBeTruthy();

    const inbound = await prisma.inboundOrderMessage.findFirst({
      where: { companyId, salesOrderId, channel: 'QUOTE' },
    });
    expect(inbound?.status).toBe('ACCEPTED');
  });

  it('multi-line quote partial dispatch requires outstanding reason like checkout', async () => {
    const quote = await authPost(token, '/api/inventory/quotes', {
      customerName: 'Multi-line quote',
      quoteDate: today,
      lines: [
        { resourceId, quantity: 2, unit: 'NOS', rate: 90 },
        { resourceId: resourceId2, quantity: 4, unit: 'NOS', rate: 70 },
      ],
    });
    expect(quote.status).toBe(201);
    const quoteId = quote.body.data.id as string;
    await authPost(token, `/api/inventory/quotes/${quoteId}/action`, { action: 'send' });
    await authPost(token, `/api/inventory/quotes/${quoteId}/action`, { action: 'accept' });
    const convert = await authPost(token, `/api/inventory/quotes/${quoteId}/sales-order`);
    const salesOrderId = convert.body.data.salesOrder.id as string;

    const confirm = await authPost(token, `${TX}/sales-orders/${salesOrderId}/action`, { action: 'confirm' });
    expect(confirm.status).toBe(200);

    const inv = await prisma.invoice.findFirst({
      where: { companyId, salesOrderId, notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER } },
    });
    expect(inv?.status).toBe('DRAFT');

    const soLines = await prisma.salesOrderLine.findMany({ where: { salesOrderId }, orderBy: { id: 'asc' } });
    expect(soLines.length).toBe(2);
    const shipLineId = soLines[0]!.id;

    const packBoth = await authPatch(token, `${INBOUND}/mailroom-board/lane`, {
      salesOrderLineIds: soLines.map((l) => l.id),
      lane: 'PACKAGING',
    });
    expect(packBoth.status).toBe(200);

    const shipOneOnly = await authPost(token, `${INBOUND}/mailroom-board/direct-dispatch`, {
      salesOrderId,
      fleetVehicleId,
      matches: [{ salesOrderLineId: shipLineId, quantity: 2 }],
      partialReason: {
        reasonCategory: 'STOCK_UNAVAILABLE',
        explanation: 'Quote mailroom — second line still packing',
      },
    });
    expect(shipOneOnly.status).toBe(200);

    const invAfter = await prisma.invoice.findFirst({
      where: { id: inv!.id },
      include: { lineItems: true },
    });
    const shippedItem = invAfter?.lineItems.find((li) => li.resourceId === resourceId);
    expect(Number(shippedItem?.quantity)).toBe(2);
    expect(invAfter?.status).toBe('SENT');

    const line2 = await prisma.salesOrderLine.findFirst({ where: { id: soLines[1]!.id } });
    expect(Number(line2?.deliveredQty)).toBe(0);
    expect(['PACKAGING', 'PARTIAL_DISPATCHED']).toContain(line2?.mailroomLane);

    const board = await authGet(token, `${INBOUND}/mailroom-board?singlePage=true`);
    const partialCard = (board.body.data.partialDispatched as Array<{ salesOrderId: string; lines: unknown[] }>).find(
      (c) => c.salesOrderId === salesOrderId,
    );
    expect(partialCard?.lines.length).toBeGreaterThanOrEqual(1);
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