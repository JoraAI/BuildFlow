import { compareDateOnly, dateOnlyFromDate, parseDateOnlyToDate, todayDateOnly } from './date';

export type ShipBySla = 'ok' | 'due_soon' | 'overdue';

export const DEFAULT_PO_SHIP_BY_DAYS = 3;

export function addCalendarDays(dateOnly: string, days: number): string {
  const d = parseDateOnlyToDate(dateOnly);
  d.setUTCDate(d.getUTCDate() + days);
  return dateOnlyFromDate(d);
}

export function daysBetweenDateOnly(from: string, to: string): number {
  const a = parseDateOnlyToDate(from).getTime();
  const b = parseDateOnlyToDate(to).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** Red when past due; yellow when due within 1 calendar day (inclusive). */
export function shipBySla(shipBy: string, today = todayDateOnly()): ShipBySla {
  if (compareDateOnly(today, shipBy) > 0) return 'overdue';
  const daysUntil = daysBetweenDateOnly(today, shipBy);
  if (daysUntil <= 1) return 'due_soon';
  return 'ok';
}

export function worstSla(slugs: ShipBySla[]): ShipBySla {
  if (slugs.some((s) => s === 'overdue')) return 'overdue';
  if (slugs.some((s) => s === 'due_soon')) return 'due_soon';
  return 'ok';
}