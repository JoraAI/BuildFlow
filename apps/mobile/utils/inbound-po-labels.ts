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
    default:
      return String(channel);
  }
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