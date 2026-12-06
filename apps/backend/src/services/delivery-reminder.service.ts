/**
 * Scheduled-delivery reminders.
 *
 * Two days before a CONFIRMED sales order's delivery date (and for orders
 * scheduled inside that window) notify the inventory owners/managers once. The
 * message always announces the delivery and names any items that are short of
 * stock right now, since scheduling is allowed without stock.
 */
import { prisma } from '../lib/prisma';
import { logger } from '../config/logger';
import { notifyMany } from './notification.service';
import { loadUnitFactors, unitFactorKey, toBaseQty } from './company-unit.service';
import { todayDateOnly, parseDateOnlyToDate, dateOnlyFromDate } from '@buildflow/shared';

export const DELIVERY_REMINDER_DAYS = 2;
export const SCHEDULED_DELIVERY_REMINDER = 'SCHEDULED_DELIVERY_REMINDER';

const DAY_MS = 24 * 60 * 60 * 1000;

function round3(n: number) {
  return Math.round(n * 1000) / 1000;
}

function fmtQty(n: number) {
  return String(round3(n));
}

export interface DeliveryShortage {
  name: string;
  unit: string;
  short: number;
}

/** Items on this order that exceed on-hand stock across the project's locations. */
async function orderShortages(
  companyId: string,
  projectId: string,
  lines: Array<{ resourceId: string; unit: string; quantity: unknown; deliveredQty: unknown }>,
): Promise<DeliveryShortage[]> {
  if (lines.length === 0) return [];
  const [factors, resources, balances] = await Promise.all([
    loadUnitFactors(
      companyId,
      lines.map((l) => ({ resourceId: l.resourceId, unit: l.unit })),
    ),
    prisma.resource.findMany({
      where: { id: { in: lines.map((l) => l.resourceId) } },
      select: { id: true, name: true, unit: true },
    }),
    prisma.stockBalance.findMany({
      where: {
        resourceId: { in: lines.map((l) => l.resourceId) },
        location: { companyId, projectId },
      },
      select: { resourceId: true, quantity: true },
    }),
  ]);

  const onHand = new Map<string, number>();
  for (const b of balances) {
    onHand.set(b.resourceId, (onHand.get(b.resourceId) ?? 0) + Number(b.quantity));
  }
  const need = new Map<string, number>();
  for (const l of lines) {
    const remaining = Number(l.quantity) - Number(l.deliveredQty);
    if (remaining <= 0) continue;
    const factor = factors.get(unitFactorKey(l.resourceId, l.unit)) ?? 1;
    need.set(l.resourceId, (need.get(l.resourceId) ?? 0) + toBaseQty(remaining, factor));
  }
  const byId = new Map(resources.map((r) => [r.id, r]));

  const out: DeliveryShortage[] = [];
  for (const [resourceId, qty] of need) {
    const have = Math.max(0, onHand.get(resourceId) ?? 0);
    const short = round3(qty - have);
    if (short <= 1e-9) continue;
    const r = byId.get(resourceId);
    out.push({ name: r?.name ?? 'Item', unit: r?.unit ?? '', short });
  }
  return out;
}

export function buildReminderMessage(
  soNumber: string,
  customerName: string,
  deliveryDate: string,
  shortages: DeliveryShortage[],
): { title: string; body: string } {
  const title = `Delivery due ${deliveryDate}: ${soNumber}`;
  if (shortages.length === 0) {
    return {
      title,
      body: `${soNumber} for ${customerName} is due for delivery on ${deliveryDate}. Stock looks sufficient.`,
    };
  }
  const shown = shortages
    .slice(0, 4)
    .map((s) => `${s.name} short by ${fmtQty(s.short)} ${s.unit}`.trim())
    .join(', ');
  const more = shortages.length > 4 ? ` and ${shortages.length - 4} more` : '';
  return {
    title,
    body: `${soNumber} for ${customerName} is due for delivery on ${deliveryDate}. Not enough stock yet: ${shown}${more}.`,
  };
}

/**
 * Send due reminders. `today` (YYYY-MM-DD) is injectable for tests. Returns the
 * number of orders reminded. Never throws for a single bad order.
 */
export async function sendDueDeliveryReminders(
  opts: { today?: string } = {},
): Promise<{ reminded: number }> {
  const now = new Date();
  const today = parseDateOnlyToDate(opts.today ?? todayDateOnly());
  const windowEnd = new Date(today.getTime() + DELIVERY_REMINDER_DAYS * DAY_MS);

  const orders = await prisma.salesOrder.findMany({
    where: {
      status: 'CONFIRMED',
      deliveryReminderSentAt: null,
      expectedDelivery: { gte: today, lte: windowEnd },
      company: { subscriptionPlan: 'INVENTORY' },
    },
    include: { lines: true },
    take: 500,
  });

  let reminded = 0;
  for (const so of orders) {
    try {
      if (!so.expectedDelivery) continue;
      // Claim the order first so concurrent runs never double-send.
      const claim = await prisma.salesOrder.updateMany({
        where: { id: so.id, deliveryReminderSentAt: null },
        data: { deliveryReminderSentAt: now },
      });
      if (claim.count === 0) continue;

      const recipients = (
        await prisma.user.findMany({
          where: {
            companyId: so.companyId,
            role: { in: ['OWNER', 'INVENTORY_MANAGER'] },
            isActive: true,
          },
          select: { id: true },
        })
      ).map((u) => u.id);

      const date = dateOnlyFromDate(so.expectedDelivery);
      const shortages = await orderShortages(so.companyId, so.projectId, so.lines);
      const { title, body } = buildReminderMessage(so.soNumber, so.customerName, date, shortages);
      if (recipients.length > 0) {
        await notifyMany(recipients, {
          companyId: so.companyId,
          title,
          body,
          type: SCHEDULED_DELIVERY_REMINDER,
          // Date, so the mobile deep link can open the Schedule tab on that day.
          referenceId: date,
        });
      }
      reminded += 1;
    } catch (err) {
      logger.warn('Delivery reminder failed (non-fatal)', { salesOrderId: so.id, error: String(err) });
    }
  }

  if (reminded > 0) logger.info(`Delivery reminders sent for ${reminded} order(s)`);
  return { reminded };
}
