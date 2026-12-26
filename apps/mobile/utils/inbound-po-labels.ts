/**
 * User-facing labels for customer PO ingest (not vendor procurement).
 */
import type { InboundOrderChannel, InboundOrderStatus } from '@/services/inbound-orders.queries';

export const INBOUND_INBOX_TITLE = 'Customer PO inbox';
export const INBOUND_INBOX_SUBTITLE =
  'WhatsApp, email, and uploads arrive here. We read PDFs, images, and Excel; you map lines to the item master, then confirm → Sales orders.';

export function inboundChannelLabel(channel: InboundOrderChannel | string): string {
  switch (channel) {
    case 'WHATSAPP':
      return 'WhatsApp';
    case 'EMAIL':
      return 'Email';
    case 'UPLOAD':
      return 'Upload';
    case 'QUOTE':
      return 'Quote';
    case 'MANUAL':
      return 'Manual order';
    case 'CHECKOUT':
      return 'Counter sale';
    default:
      return String(channel);
  }
}

/** Hide raw Prisma/server dumps in the PO review UI. */
export function inboundErrorNotesForDisplay(notes: string | null | undefined): string | null {
  if (!notes?.trim()) return null;
  const n = notes.trim();
  if (n.includes('inbound_catalog_aliases') && n.includes('does not exist')) {
    return 'Server needs the latest database migration (inbound_catalog_aliases). Redeploy the backend with migrations, then re-upload this file.';
  }
  if (n.includes('PrismaClientKnownRequestError') || n.startsWith('PrismaClient')) {
    return 'We could not process this PO on the server. Try again after the app is updated, or use a clearer Excel/PDF export.';
  }
  return n.length > 320 ? `${n.slice(0, 320)}…` : n;
}

export function inboundStatusLabel(status: InboundOrderStatus | string): string {
  switch (status) {
    case 'RECEIVED':
      return 'Received';
    case 'EXTRACTING':
      return 'Reading PO…';
    case 'NEEDS_REVIEW':
      return 'Check items';
    case 'ACCEPTED':
      return 'Sales order confirmed';
    case 'REJECTED':
      return 'Ignored';
    case 'FAILED':
      return 'Needs attention';
    default:
      return String(status).replace(/_/g, ' ');
  }
}

export type InboundSalesSource = 'WHATSAPP' | 'EMAIL' | 'UPLOAD';

export function isCustomerPoSalesSource(source: string | null | undefined): source is InboundSalesSource {
  return source === 'WHATSAPP' || source === 'EMAIL' || source === 'UPLOAD';
}

export function salesOrderSourceLabel(source: string | null | undefined): string | null {
  if (!isCustomerPoSalesSource(source)) return null;
  return 'Customer PO';
}