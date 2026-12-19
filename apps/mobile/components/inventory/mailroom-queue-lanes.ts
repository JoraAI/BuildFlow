import type { MailroomPoCard } from '@/services/inbound-orders.queries';

export type MailroomColumnId = 'open' | 'packaging' | 'dispatched';

export const MAILROOM_COLUMNS: Array<{
  column: MailroomColumnId;
  droppableId: string;
  laneApi: 'OPEN' | 'PACKAGING' | 'DISPATCHED';
  title: string;
  subtitle: string;
  borderClass: string;
  headerClass: string;
  acceptsDrop: boolean;
}> = [
  {
    column: 'open',
    droppableId: 'mailroom-col-open',
    laneApi: 'OPEN',
    title: 'Open POs',
    subtitle: 'Newly confirmed; expand for line items',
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

export function cardsForColumn(
  column: MailroomColumnId,
  board: {
    openPos: MailroomPoCard[];
    yetToDispatch: MailroomPoCard[];
    dispatched: MailroomPoCard[];
  },
): MailroomPoCard[] {
  if (column === 'open') return board.openPos;
  if (column === 'packaging') return board.yetToDispatch;
  return board.dispatched;
}