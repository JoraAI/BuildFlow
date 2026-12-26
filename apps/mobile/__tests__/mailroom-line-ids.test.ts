import {
  mailroomLinesForDispatchModal,
  mailroomLineIdsForPoDrag,
} from '@/components/inventory/mailroom-line-ids';
import type { MailroomPoCard } from '@/services/inbound-orders.queries';

function multiLinePackingCard(channel: MailroomPoCard['channel']): MailroomPoCard {
  const line = (id: string, name: string, remainingQty: number) => ({
    salesOrderLineId: id,
    itemName: name,
    remainingQty,
    unit: 'nos',
    reservedQty: 0,
    shipBy: '2026-01-04',
    sla: 'ok' as const,
    mailroomLane: 'PACKAGING' as const,
    deliveredQty: 0,
    orderedQty: remainingQty,
    rate: 100,
  });
  const inboundChannels = new Set<MailroomPoCard['channel']>(['QUOTE', 'EMAIL', 'WHATSAPP', 'UPLOAD']);
  return {
    inboundId: inboundChannels.has(channel) ? `inb-${channel}` : null,
    salesOrderId: 'so-mailroom',
    soNumber: 'SO-1',
    customerName: 'Customer',
    channel,
    externalPoNumber: null,
    receivedAt: '2026-01-01T10:00:00.000Z',
    shipBy: '2026-01-04',
    sla: 'ok',
    lineCount: 2,
    dispatchedLineQty: 0,
    remainingLineQty: 5,
    fulfillmentPercent: 0,
    hasDelayedLine: false,
    lines: [line('line-a', 'Item A', 2), line('line-b', 'Item B', 3)],
  };
}

describe('mailroomLinesForDispatchModal', () => {
  it.each(['CHECKOUT', 'QUOTE', 'MANUAL', 'WHATSAPP', 'EMAIL', 'UPLOAD'] as const)(
    'lists every dispatchable line for partial ship (%s channel)',
    (channel) => {
      const rows = mailroomLinesForDispatchModal(multiLinePackingCard(channel));
      expect(rows.map((r) => r.salesOrderLineId).sort()).toEqual(['line-a', 'line-b']);
    },
  );
});

describe('mailroomLineIdsForPoDrag', () => {
  it.each(['QUOTE', 'EMAIL', 'WHATSAPP'] as const)(
    'preselects all packable lines when dragging a %s PO card from packing',
    (channel) => {
      const ids = mailroomLineIdsForPoDrag(multiLinePackingCard(channel), 'packing');
      expect(ids.sort()).toEqual(['line-a', 'line-b']);
    },
  );
});