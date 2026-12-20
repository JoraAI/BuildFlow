import type { InboundOrderChannel, InboundOrderMessage, MailroomIncomingRow } from '@/services/inbound-orders.queries';

export function mailroomIncomingStubMessage(row: MailroomIncomingRow): InboundOrderMessage {
  return {
    id: row.id,
    channel: row.channel as InboundOrderChannel,
    externalId: row.id,
    fromAddress: row.fromAddress,
    fromPhone: row.fromPhone,
    subject: row.subject,
    receivedAt: row.receivedAt,
    status: row.status as InboundOrderMessage['status'],
  };
}