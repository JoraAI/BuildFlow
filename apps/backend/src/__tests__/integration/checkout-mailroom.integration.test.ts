/**
 * Enterprise checkout → mailroom: no stock OUT at confirm; board OPEN card; dispatch links invoice movement.
 */
import { prisma } from '../../lib/prisma';
import { CHECKOUT_MAILROOM_NOTES_MARKER, todayDateOnly } from '@buildflow/shared';
import { authGet, authPatch, authPost, registerInventoryAndLogin } from './test-helpers';

const INBOUND = '/api/inventory/inbound-orders';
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

describe('Checkout mailroom (integration)', () => {
  const suffix = `chk${Date.now().toString().slice(-7)}`;
  const today = todayDateOnly();

  let token: string;
  let companyId: string;
  let projectId: string;
  let resourceId: string;
  let locationBalanceBefore: number;
  let fleetVehicleId: string;

  beforeAll(async () => {
    await assertEnterpriseSchema();
    const reg = await registerInventoryAndLogin({
      suffix,
      companyName: `Checkout Mailroom ${suffix}`,
      vertical: 'WHOLESALER',
    });
    token = reg.token;
    companyId = reg.companyId;
    projectId = reg.defaultProjectId;

    const item = await authPost(token, '/api/resources', {
      name: `Checkout item ${suffix}`,
      type: 'MATERIAL',
      unit: 'NOS',
      rate: 120,
      costPrice: 60,
      distributorRate: 120,
      customerRate: 120,
    });
    expect(item.status).toBe(201);
    resourceId = item.body.data.id as string;

    const rec = await authPost(token, '/api/inventory/stock/quick-receipt', {
      vendorName: 'Vendor',
      invoiceNumber: `GRN-${suffix}`,
      receivedDate: today,
      lines: [{ resourceId, quantity: 50, unitCost: 60 }],
    });
    expect(rec.status).toBe(201);

    const bal = await prisma.stockBalance.findFirst({
      where: { resourceId, location: { companyId, projectId } },
    });
    locationBalanceBefore = Number(bal?.quantity ?? 0);

    const fleet = await authPost(token, FLEET, {
      registrationNumber: `KA01CHK${suffix.slice(-4)}`,
      displayName: `Van ${suffix}`,
      ownership: 'OWN',
    });
    expect(fleet.status).toBe(201);
    fleetVehicleId = fleet.body.data.id as string;
  });

  it('confirm checkout-mailroom creates CONFIRMED SO, draft invoice, no stock OUT', async () => {
    const res = await authPost(token, `/api/projects/${projectId}/procurement/stock/checkout-mailroom`, {
      lines: [{ resourceId, quantity: 3, unitPrice: 120 }],
      customerName: 'Walk-in',
    });
    expect(res.status).toBe(201);
    const { salesOrderId, soNumber, draftInvoiceId } = res.body.data;
    expect(soNumber).toBeTruthy();
    expect(draftInvoiceId).toBeTruthy();

    const so = await prisma.salesOrder.findFirst({ where: { id: salesOrderId, companyId } });
    expect(so?.status).toBe('CONFIRMED');
    expect(so?.notes).toContain(CHECKOUT_MAILROOM_NOTES_MARKER);

    const lines = await prisma.salesOrderLine.findMany({ where: { salesOrderId } });
    expect(lines.every((l) => l.mailroomLane === 'OPEN')).toBe(true);
    expect(lines.every((l) => Number(l.deliveredQty) === 0)).toBe(true);

    const inv = await prisma.invoice.findFirst({ where: { id: draftInvoiceId, companyId } });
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

    const lineId = lines[0]!.id;
    const pack = await authPatch(token, `${INBOUND}/mailroom-board/lane`, {
      salesOrderLineIds: [lineId],
      lane: 'PACKAGING',
    });
    expect(pack.status).toBe(200);

    const dispatch = await authPost(token, `${INBOUND}/mailroom-board/direct-dispatch`, {
      salesOrderId,
      fleetVehicleId,
      matches: [{ salesOrderLineId: lineId, quantity: 3 }],
    });
    expect(dispatch.status).toBe(200);

    const balDispatched = await prisma.stockBalance.findFirst({
      where: { resourceId, location: { companyId, projectId } },
    });
    expect(Number(balDispatched?.quantity)).toBe(locationBalanceBefore - 3);

    const invAfter = await prisma.invoice.findFirst({ where: { id: draftInvoiceId } });
    expect(invAfter?.stockMovementId).toBeTruthy();
  });

  it('allows confirm when requested qty exceeds on-hand (no stock check at confirm)', async () => {
    const before = await prisma.stockBalance.findFirst({
      where: { resourceId, location: { companyId, projectId } },
    });
    const onHand = Number(before?.quantity ?? 0);

    const over = await authPost(token, `/api/projects/${projectId}/procurement/stock/checkout-mailroom`, {
      lines: [{ resourceId, quantity: onHand + 100, unitPrice: 120 }],
    });
    expect(over.status).toBe(201);

    const after = await prisma.stockBalance.findFirst({
      where: { resourceId, location: { companyId, projectId } },
    });
    expect(Number(after?.quantity)).toBe(onHand);
  });
});