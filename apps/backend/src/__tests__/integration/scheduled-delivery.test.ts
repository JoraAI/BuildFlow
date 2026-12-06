/**
 * IM scheduled deliveries: "Delivery will be later" at checkout.
 * - No stock deduction at schedule time
 * - Draft invoice dated delivery date; advance => SENT + payment
 * - Fulfil: stock OUT once, no duplicate invoice
 * - Reschedule / cancel guards; schedule reads
 */
import { prisma } from '../../lib/prisma';
import { authGet, authPost, authPatch, registerInventoryAndLogin } from './test-helpers';
import { todayDateOnly } from '@buildflow/shared';

function addDays(dateOnly: string, n: number): string {
  const d = new Date(`${dateOnly}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

describe('Scheduled deliveries (integration)', () => {
  let token: string;
  let resourceId: string;
  let projectId: string;
  let companyId: string;
  const suffix = `sd${Date.now().toString().slice(-8)}`;
  const today = todayDateOnly();
  const future = addDays(today, 3);
  const BASE = '/api/inventory/transactions/sales-orders';

  async function stockBalance(): Promise<number> {
    const res = await authGet(token, `/api/projects/${projectId}/procurement/stock/summary`);
    expect(res.status).toBe(200);
    const rows = res.body.data as Array<{
      resourceId: string;
      balance?: number;
      quantityOnHand?: number;
    }>;
    const row = rows.find((r) => r.resourceId === resourceId);
    return Number(row?.balance ?? row?.quantityOnHand ?? 0);
  }

  beforeAll(async () => {
    const reg = await registerInventoryAndLogin({
      suffix,
      companyName: `Schedule Co ${suffix}`,
      vertical: 'WHOLESALER',
    });
    token = reg.token;
    companyId = reg.companyId;
    projectId = reg.defaultProjectId;

    const item = await authPost(token, '/api/resources', {
      name: `Sched Item ${suffix}`,
      type: 'MATERIAL',
      unit: 'NOS',
      rate: 100,
      costPrice: 60,
      distributorRate: 100,
      customerRate: 100,
    });
    expect(item.status).toBe(201);
    resourceId = item.body.data.id;

    const rec = await authPost(token, '/api/inventory/stock/quick-receipt', {
      vendorName: 'Vendor',
      invoiceNumber: `INV-${suffix}`,
      receivedDate: today,
      lines: [{ resourceId, quantity: 50, unitCost: 60 }],
    });
    expect(rec.status).toBe(201);
  });

  it('rejects past dates and missing customer', async () => {
    const past = await authPost(token, `${BASE}/scheduled`, {
      customerName: 'Past Buyer',
      deliveryDate: addDays(today, -1),
      lines: [{ resourceId, quantity: 1, unitPrice: 100 }],
    });
    expect(past.status).toBeGreaterThanOrEqual(400);

    const noCustomer = await authPost(token, `${BASE}/scheduled`, {
      deliveryDate: future,
      lines: [{ resourceId, quantity: 1, unitPrice: 100 }],
    });
    expect(noCustomer.status).toBeGreaterThanOrEqual(400);
  });

  let orderNoAdvance: { id: string; invoice: { id: string } };
  let orderAdvance: { id: string; invoice: { id: string } };

  it('schedules without advance: DRAFT invoice, stock unchanged', async () => {
    const before = await stockBalance();
    const res = await authPost(token, `${BASE}/scheduled`, {
      customerName: 'Later Buyer',
      customerPhone: '9876500001',
      deliveryDate: future,
      taxMode: 'NON_GST',
      lines: [{ resourceId, quantity: 5, unitPrice: 100 }],
    });
    expect(res.status).toBe(201);
    orderNoAdvance = res.body.data;
    expect(res.body.data.expectedDelivery).toBe(future);
    expect(res.body.data.status).toBe('CONFIRMED');
    expect(res.body.data.invoice.status).toBe('DRAFT');
    expect(Number(res.body.data.invoice.total)).toBeCloseTo(500, 2);
    expect(await stockBalance()).toBeCloseTo(before, 3);
  });

  it('schedules with advance: invoice SENT + payment recorded', async () => {
    const res = await authPost(token, `${BASE}/scheduled`, {
      customerName: 'Advance Buyer',
      customerPhone: '9876500002',
      deliveryDate: future,
      taxMode: 'NON_GST',
      lines: [{ resourceId, quantity: 4, unitPrice: 100 }],
      advanceAmount: 150,
      advanceMethod: 'UPI',
    });
    expect(res.status).toBe(201);
    orderAdvance = res.body.data;
    expect(res.body.data.invoice.status).toBe('SENT');
    expect(Number(res.body.data.invoice.paidAmount)).toBeCloseTo(150, 2);
    expect(Number(res.body.data.balanceDue)).toBeCloseTo(250, 2);

    // Advance lands in today's cash book as a sale collection against the invoice.
    const cash = await authGet(token, `/api/inventory/cash-book?date=${today}`);
    expect(cash.status).toBe(200);
    const collection = (cash.body.data.entries as Array<{
      entryType: string;
      direction: string;
      amount: number;
      invoiceId?: string | null;
    }>).find((e) => e.entryType === 'SALE_COLLECTION' && e.invoiceId === res.body.data.invoice.id);
    expect(collection).toBeTruthy();
    expect(collection!.direction).toBe('IN');
    expect(Number(collection!.amount)).toBeCloseTo(150, 2);

    // Outstanding receivable PDF still generates with a scheduled balance.
    const pdf = await authGet(token, '/api/export/outstanding-receivable.pdf');
    expect(pdf.status).toBe(200);

    const tooMuch = await authPost(token, `${BASE}/scheduled`, {
      customerName: 'Greedy',
      deliveryDate: future,
      taxMode: 'NON_GST',
      lines: [{ resourceId, quantity: 1, unitPrice: 100 }],
      advanceAmount: 500,
    });
    expect(tooMuch.status).toBeGreaterThanOrEqual(400);
  });

  it('lists schedule by range, upcoming and committed quantities', async () => {
    const range = await authGet(
      token,
      `${BASE}/schedule?from=${today}&to=${addDays(today, 30)}`,
    );
    expect(range.status).toBe(200);
    const ids = (range.body.data.orders as Array<{ id: string }>).map((o) => o.id);
    expect(ids).toEqual(expect.arrayContaining([orderNoAdvance.id, orderAdvance.id]));

    const upcoming = await authGet(token, `${BASE}/schedule/upcoming?limit=10`);
    expect(upcoming.status).toBe(200);
    expect(upcoming.body.data.totalCount).toBeGreaterThanOrEqual(2);

    const committed = await authGet(token, `${BASE}/schedule/committed`);
    expect(committed.status).toBe(200);
    const qty = Number((committed.body.data.committed as Record<string, number>)[resourceId] ?? 0);
    expect(qty).toBeCloseTo(9, 3);
  });

  it('reschedules a confirmed order and syncs the invoice date', async () => {
    const newDate = addDays(today, 5);
    const res = await authPatch(token, `${BASE}/${orderNoAdvance.id}/delivery-date`, {
      deliveryDate: newDate,
    });
    expect(res.status).toBe(200);
    const bad = await authPatch(token, `${BASE}/${orderNoAdvance.id}/delivery-date`, {
      deliveryDate: addDays(today, -2),
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);

    const inv = await prisma.invoice.findUnique({ where: { id: orderNoAdvance.invoice.id } });
    expect(inv!.invoiceDate.toISOString().slice(0, 10)).toBe(newDate);
  });

  it('fulfils: stock OUT once, same invoice reused, SO INVOICED', async () => {
    const before = await stockBalance();
    const res = await authPost(token, `${BASE}/${orderNoAdvance.id}/fulfill`, {});
    expect(res.status).toBe(200);
    expect(res.body.data.invoiceId).toBe(orderNoAdvance.invoice.id);
    expect(await stockBalance()).toBeCloseTo(before - 5, 3);

    const so = await prisma.salesOrder.findUnique({ where: { id: orderNoAdvance.id } });
    expect(so!.status).toBe('INVOICED');
    const invoices = await prisma.invoice.count({ where: { salesOrderId: orderNoAdvance.id } });
    expect(invoices).toBe(1);

    const again = await authPost(token, `${BASE}/${orderNoAdvance.id}/fulfill`, {});
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(await stockBalance()).toBeCloseTo(before - 5, 3);
  });

  it('cancel needs an answer when an advance exists; cancels an unpaid draft order directly', async () => {
    const blocked = await authPost(token, `${BASE}/${orderAdvance.id}/action`, { action: 'cancel' });
    expect(blocked.status).toBeGreaterThanOrEqual(400);

    const fresh = await authPost(token, `${BASE}/scheduled`, {
      customerName: 'Cancel Me',
      deliveryDate: future,
      taxMode: 'NON_GST',
      lines: [{ resourceId, quantity: 1, unitPrice: 100 }],
    });
    expect(fresh.status).toBe(201);
    const ok = await authPost(token, `${BASE}/${fresh.body.data.id}/action`, { action: 'cancel' });
    expect(ok.status).toBe(200);
    const left = await prisma.invoice.count({ where: { id: fresh.body.data.invoice.id } });
    expect(left).toBe(0);
  });

  async function advanceOrder(advance: number, method: 'CASH' | 'UPI' = 'UPI') {
    const res = await authPost(token, `${BASE}/scheduled`, {
      customerName: `Cancel Adv ${advance}`,
      customerPhone: '9876500077',
      deliveryDate: future,
      taxMode: 'NON_GST',
      lines: [{ resourceId, quantity: 2, unitPrice: 100 }],
      advanceAmount: advance,
      advanceMethod: method,
    });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; soNumber: string; invoice: { id: string } };
  }

  const cashEntriesFor = async (soNumber: string) =>
    prisma.inventoryCashBookEntry.findMany({
      where: { companyId, description: { contains: soNumber } },
      orderBy: { createdAt: 'asc' },
    });

  it('cancel with advance: kept (non-refundable) stays as income', async () => {
    const o = await advanceOrder(60);
    // The question is mandatory when an advance exists.
    const noAnswer = await authPost(token, `${BASE}/${o.id}/action`, { action: 'cancel' });
    expect(noAnswer.status).toBeGreaterThanOrEqual(400);
    expect((await prisma.salesOrder.findUnique({ where: { id: o.id } }))!.status).toBe('CONFIRMED');

    const res = await authPost(token, `${BASE}/${o.id}/action`, { action: 'cancel', advanceRefunded: false });
    expect(res.status).toBe(200);

    const so = await prisma.salesOrder.findUnique({ where: { id: o.id } });
    expect(so!.status).toBe('CANCELLED');
    expect(so!.notes).toMatch(/advance Rs 60\.00 kept/);
    expect(await prisma.invoice.count({ where: { id: o.invoice.id } })).toBe(0);

    const entries = await cashEntriesFor(o.soNumber);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.direction).toBe('IN');
    expect(entries[0]!.entryType).toBe('ADJUSTMENT');
    expect(entries[0]!.description).toMatch(/kept/);

    const j = await prisma.journalEntry.findFirst({ where: { companyId, reference: o.soNumber } });
    expect(j!.debitAccount).toBe('Accounts Receivable');
    expect(j!.creditAccount).toBe('Other Income');
    expect(Number(j!.amount)).toBeCloseTo(60, 2);
  });

  it('cancel with advance: refunded records money out and reverses the payment', async () => {
    const o = await advanceOrder(80);
    const res = await authPost(token, `${BASE}/${o.id}/action`, {
      action: 'cancel',
      advanceRefunded: true,
      refundMethod: 'CASH',
    });
    expect(res.status).toBe(200);

    const so = await prisma.salesOrder.findUnique({ where: { id: o.id } });
    expect(so!.status).toBe('CANCELLED');
    expect(so!.notes).toMatch(/advance Rs 80\.00 refunded via CASH/);
    expect(await prisma.invoice.count({ where: { id: o.invoice.id } })).toBe(0);

    const entries = await cashEntriesFor(o.soNumber);
    expect(entries).toHaveLength(2);
    const inE = entries.find((e) => e.direction === 'IN')!;
    const outE = entries.find((e) => e.direction === 'OUT')!;
    expect(inE.entryType).toBe('ADJUSTMENT');
    expect(outE.entryType).toBe('ADJUSTMENT');
    expect(outE.paymentMode).toBe('CASH');
    expect(Number(outE.amount)).toBeCloseTo(Number(inE.amount), 2);

    const j = await prisma.journalEntry.findFirst({ where: { companyId, reference: o.soNumber } });
    expect(j!.debitAccount).toBe('Accounts Receivable');
    expect(j!.creditAccount).toBe('Bank/Cash');
  });

  it('cancel is refused once goods were delivered', async () => {
    const again = await authPost(token, `${BASE}/${orderNoAdvance.id}/action`, { action: 'cancel' });
    expect(again.status).toBeGreaterThanOrEqual(400);
  });

  it('keeps scheduled orders out of counter sales marker', async () => {
    const so = await prisma.salesOrder.findUnique({ where: { id: orderAdvance.id } });
    expect(so!.notes).toContain('SCHEDULED_SALE');
    expect(so!.notes).not.toContain('AUTO_STOCK_ISSUE');
  });
});
