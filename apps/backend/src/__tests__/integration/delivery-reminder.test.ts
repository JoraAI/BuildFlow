/**
 * Scheduled deliveries without stock + the 2-days-before reminder.
 * - Scheduling never needs stock (even a shortage is accepted)
 * - Reminder fires once for orders due within 2 days, names shortages
 * - Orders further out are not reminded; reschedule re-arms the reminder
 */
import { prisma } from '../../lib/prisma';
import { authPost, authPatch, registerInventoryAndLogin } from './test-helpers';
import { todayDateOnly } from '@buildflow/shared';
import {
  sendDueDeliveryReminders,
  SCHEDULED_DELIVERY_REMINDER,
} from '../../services/delivery-reminder.service';

function addDays(dateOnly: string, n: number): string {
  const d = new Date(`${dateOnly}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

describe('Scheduled delivery reminder (integration)', () => {
  let token: string;
  let userId: string;
  let resourceId: string;
  let neverStockedId: string;
  const suffix = `dr${Date.now().toString().slice(-8)}`;
  const today = todayDateOnly();
  const BASE = '/api/inventory/transactions/sales-orders';

  const schedule = async (qty: number, date: string, id = resourceId) => {
    const res = await authPost(token, `${BASE}/scheduled`, {
      customerName: 'Reminder Buyer',
      customerPhone: '9876500009',
      deliveryDate: date,
      taxMode: 'NON_GST',
      lines: [{ resourceId: id, quantity: qty, unitPrice: 100 }],
    });
    expect(res.status).toBe(201);
    return res.body.data as { id: string; soNumber: string };
  };

  const reminders = () =>
    prisma.notification.findMany({
      where: { userId, type: SCHEDULED_DELIVERY_REMINDER },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    const reg = await registerInventoryAndLogin({
      suffix,
      companyName: `Reminder Co ${suffix}`,
      vertical: 'WHOLESALER',
    });
    token = reg.token;
    userId = reg.userId;

    const mk = async (name: string) => {
      const item = await authPost(token, '/api/resources', {
        name,
        type: 'MATERIAL',
        unit: 'NOS',
        rate: 100,
        costPrice: 60,
        distributorRate: 100,
        customerRate: 100,
      });
      expect(item.status).toBe(201);
      return item.body.data.id as string;
    };
    resourceId = await mk(`Reminder Item ${suffix}`);
    neverStockedId = await mk(`Reminder Unstocked ${suffix}`);

    const rec = await authPost(token, '/api/inventory/stock/quick-receipt', {
      vendorName: 'Vendor',
      invoiceNumber: `INV-${suffix}`,
      receivedDate: today,
      lines: [{ resourceId, quantity: 5, unitCost: 60 }],
    });
    expect(rec.status).toBe(201);
  });

  it('schedules an order for an item that was never stocked', async () => {
    const so = await schedule(3, addDays(today, 20), neverStockedId);
    expect(so.id).toBeTruthy();
  });

  it('reminds once for an order due in 2 days and names the shortage', async () => {
    const so = await schedule(8, addDays(today, 2)); // 5 on hand -> short by 3
    const res = await sendDueDeliveryReminders({ today });
    expect(res.reminded).toBeGreaterThanOrEqual(1);

    const rows = await reminders();
    const mine = rows.find((r) => r.body.includes(so.soNumber));
    expect(mine).toBeTruthy();
    expect(mine!.title).toContain(so.soNumber);
    expect(mine!.body).toMatch(/short by 3/);
    expect(mine!.referenceId).toBe(addDays(today, 2));

    const stamped = await prisma.salesOrder.findUniqueOrThrow({ where: { id: so.id } });
    expect(stamped.deliveryReminderSentAt).not.toBeNull();

    const before = (await reminders()).length;
    await sendDueDeliveryReminders({ today });
    expect((await reminders()).length).toBe(before); // idempotent
  });

  it('says stock looks fine when there is no shortage', async () => {
    const so = await schedule(1, addDays(today, 1));
    await sendDueDeliveryReminders({ today });
    const mine = (await reminders()).find((r) => r.body.includes(so.soNumber));
    expect(mine).toBeTruthy();
    expect(mine!.body).toMatch(/Stock looks sufficient/);
  });

  it('does not remind orders more than 2 days away; reschedule re-arms the reminder', async () => {
    const far = await schedule(1, addDays(today, 10));
    await sendDueDeliveryReminders({ today });
    const farRow = await prisma.salesOrder.findUniqueOrThrow({ where: { id: far.id } });
    expect(farRow.deliveryReminderSentAt).toBeNull();
    expect((await reminders()).find((r) => r.body.includes(far.soNumber))).toBeUndefined();

    // Reminded order moved out then back in: reminder is cleared on reschedule.
    const near = await schedule(1, addDays(today, 2));
    await sendDueDeliveryReminders({ today });
    expect(
      (await prisma.salesOrder.findUniqueOrThrow({ where: { id: near.id } })).deliveryReminderSentAt,
    ).not.toBeNull();

    const moved = await authPatch(token, `${BASE}/${near.id}/delivery-date`, {
      deliveryDate: addDays(today, 9),
    });
    expect(moved.status).toBe(200);
    expect(
      (await prisma.salesOrder.findUniqueOrThrow({ where: { id: near.id } })).deliveryReminderSentAt,
    ).toBeNull();
  });
});
