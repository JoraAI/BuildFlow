import type { MailroomPoCard } from '@/services/inbound-orders.queries';

export type MailroomColumnId = 'incoming' | 'open' | 'packaging' | 'dispatched';

export type MailroomLaneApi = 'OPEN' | 'PACKAGING' | 'DISPATCHED';

export const MAILROOM_COLUMNS: Array<{
  column: MailroomColumnId;
  droppableId: string;
  laneApi?: MailroomLaneApi;
  title: string;
  subtitle: string;
  borderClass: string;
  headerClass: string;
  acceptsDrop: boolean;
}> = [
  {
    column: 'incoming',
    droppableId: 'mailroom-col-incoming',
    title: 'Incoming POs',
    subtitle: 'Awaiting catalog check; drag to Open POs to confirm',
    borderClass: 'border-sky-500/50',
    headerClass: 'bg-sky-500/10',
    acceptsDrop: false,
  },
  {
    column: 'open',
    droppableId: 'mailroom-col-open',
    laneApi: 'OPEN',
    title: 'Open POs',
    subtitle: 'Confirmed; expand for line items',
    borderClass: 'border-border',
    headerClass: 'bg-surface',
    acceptsDrop: true,
  },
  {
    column: 'packaging',
    droppableId: 'mailroom-col-packaging',
    laneApi: 'PACKAGING',
    title: 'Yet to dispatch',
    subtitle: 'Packaging / ready; auto after 3 idle days in Open',
    borderClass: 'border-amber-500/40',
    headerClass: 'bg-amber-500/10',
    acceptsDrop: true,
  },
  {
    column: 'dispatched',
    droppableId: 'mailroom-col-dispatched',
    laneApi: 'DISPATCHED',
    title: 'Dispatched',
    subtitle: 'Proof approved & vehicle assigned',
    borderClass: 'border-emerald-600/40',
    headerClass: 'bg-emerald-600/10',
    acceptsDrop: true,
  },
];

export function mailroomColumnForDroppable(droppableId: string) {
  return MAILROOM_COLUMNS.find((c) => c.droppableId === droppableId);
}

export function isMailroomColumnDroppable(droppableId: string): boolean {
  return MAILROOM_COLUMNS.some((c) => c.droppableId === droppableId);
}

export function inboundDraggableId(messageId: string): string {
  return `inbound-${messageId}`;
}

export function parseInboundDraggableId(baseId: string): string | null {
  if (!baseId.startsWith('inbound-')) return null;
  return baseId.slice('inbound-'.length);
}

export function cardsForColumn(
  column: MailroomColumnId,
  board: {
    openPos: MailroomPoCard[];
    yetToDispatch: MailroomPoCard[];
    dispatched: MailroomPoCard[];
  },
): MailroomPoCard[] {
  if (column === 'incoming') return [];
  if (column === 'open') return board.openPos;
  if (column === 'packaging') return board.yetToDispatch;
  return board.dispatched;
}

/** Same sales order can appear in Open and Yet to dispatch with different lines — search source column first. */
export function findMailroomPoCard(
  board: {
    openPos: MailroomPoCard[];
    yetToDispatch: MailroomPoCard[];
    dispatched: MailroomPoCard[];
  },
  salesOrderId: string,
  preferColumn?: MailroomColumnId,
): MailroomPoCard | undefined {
  if (preferColumn && preferColumn !== 'incoming') {
    const preferred = cardsForColumn(preferColumn, board).find((c) => c.salesOrderId === salesOrderId);
    if (preferred) return preferred;
  }
  for (const col of MAILROOM_COLUMNS) {
    if (col.column === 'incoming') continue;
    const hit = cardsForColumn(col.column, board).find((c) => c.salesOrderId === salesOrderId);
    if (hit) return hit;
  }
  return undefined;
}