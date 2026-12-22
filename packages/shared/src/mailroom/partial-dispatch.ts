import { dateOnlyFromDate, parseDateOnlyToDate, todayDateOnly } from '../utils/date';
import { addCalendarDays } from '../utils/mailroom-sla';

export const MAILROOM_PARTIAL_REASON_CATEGORIES = [
  'STOCK_UNAVAILABLE',
  'SUPPLIER_DELAY',
  'QUALITY_INSPECTION',
  'CUSTOMER_HOLD',
  'TRANSPORT_UNAVAILABLE',
  'DOCUMENTATION_PENDING',
  'PRICING_CLARIFICATION',
  'OTHER',
] as const;

export type MailroomPartialReasonCategory = (typeof MAILROOM_PARTIAL_REASON_CATEGORIES)[number];

export const MAILROOM_PARTIAL_REASON_LABELS: Record<MailroomPartialReasonCategory, string> = {
  STOCK_UNAVAILABLE: 'Stock unavailable',
  SUPPLIER_DELAY: 'Supplier delay',
  QUALITY_INSPECTION: 'Quality inspection pending',
  CUSTOMER_HOLD: 'Customer requested hold',
  TRANSPORT_UNAVAILABLE: 'Transportation unavailable',
  DOCUMENTATION_PENDING: 'Documentation pending',
  PRICING_CLARIFICATION: 'Pricing/PO clarification',
  OTHER: 'Other',
};

/** Outstanding > this many calendar days → delayed (server date-only). */
export const MAILROOM_PARTIAL_DELAY_DAYS = 4;

export function mailroomOutstandingCalendarDays(
  partialSinceIso: string | Date,
  today = todayDateOnly(),
): number {
  const start =
    typeof partialSinceIso === 'string'
      ? parseDateOnlyToDate(partialSinceIso.slice(0, 10))
      : parseDateOnlyToDate(dateOnlyFromDate(partialSinceIso));
  const end = parseDateOnlyToDate(today);
  const ms = end.getTime() - start.getTime();
  return Math.max(0, Math.floor(ms / (24 * 60 * 60 * 1000)));
}

export function isMailroomOutstandingDelayed(
  partialSinceIso: string | Date,
  today = todayDateOnly(),
): boolean {
  return mailroomOutstandingCalendarDays(partialSinceIso, today) > MAILROOM_PARTIAL_DELAY_DAYS;
}

/** 0–2 normal, 3–4 aging, >4 delayed (aligns with mailroom board UX). */
export function mailroomPartialAgingTier(
  outstandingDays: number,
): 'normal' | 'aging' | 'delayed' {
  if (outstandingDays > MAILROOM_PARTIAL_DELAY_DAYS) return 'delayed';
  if (outstandingDays >= 3) return 'aging';
  return 'normal';
}

export function mailroomDelayThresholdDate(today = todayDateOnly()): string {
  return addCalendarDays(today, -MAILROOM_PARTIAL_DELAY_DAYS);
}