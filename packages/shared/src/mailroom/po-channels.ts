/**
 * PO mailroom board channels — one transition model for every queued sales order.
 * Inbound (WhatsApp/email/upload), quote/manual (PO inbox), and checkout share lanes + dispatch APIs.
 */

export const MAILROOM_INBOUND_CHANNELS = ['WHATSAPP', 'EMAIL', 'UPLOAD'] as const;
export type MailroomInboundChannel = (typeof MAILROOM_INBOUND_CHANNELS)[number];

export const MAILROOM_INTERNAL_PO_CHANNELS = ['QUOTE', 'MANUAL'] as const;
export type MailroomInternalPoChannel = (typeof MAILROOM_INTERNAL_PO_CHANNELS)[number];

export const MAILROOM_CHECKOUT_CHANNEL = 'CHECKOUT' as const;

/** Channels that appear as accepted PO cards on the mailroom kanban (after accept / confirm). */
export const MAILROOM_QUEUED_BOARD_CHANNELS = [
  ...MAILROOM_INBOUND_CHANNELS,
  ...MAILROOM_INTERNAL_PO_CHANNELS,
  MAILROOM_CHECKOUT_CHANNEL,
] as const;

export type MailroomQueuedBoardChannel = (typeof MAILROOM_QUEUED_BOARD_CHANNELS)[number];

export const MAILROOM_BOARD_FILTER_CHANNELS = [
  ...MAILROOM_INBOUND_CHANNELS,
  ...MAILROOM_INTERNAL_PO_CHANNELS,
  MAILROOM_CHECKOUT_CHANNEL,
] as const;

export type MailroomBoardFilterChannel = (typeof MAILROOM_BOARD_FILTER_CHANNELS)[number];

const QUEUED_SET = new Set<string>(MAILROOM_QUEUED_BOARD_CHANNELS);
const INBOUND_SET = new Set<string>(MAILROOM_INBOUND_CHANNELS);

export function normalizeMailroomBoardChannel(channel: string | null | undefined): string {
  return (channel ?? '').trim().toUpperCase();
}

/** True when the PO came through customer PO inbox (drag on Incoming POs applies). */
export function isMailroomInboundInboxChannel(channel: string | null | undefined): boolean {
  return INBOUND_SET.has(normalizeMailroomBoardChannel(channel));
}

/** True when the card is a mailroom-queue SO (same stage transitions for all). */
export function isMailroomQueuedBoardChannel(channel: string | null | undefined): boolean {
  return QUEUED_SET.has(normalizeMailroomBoardChannel(channel));
}