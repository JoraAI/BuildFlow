import type { MailroomBoardLine, MailroomPoCard } from '@/services/inbound-orders.queries';
import { isMailroomStageTransitionAllowed, type MailroomStageId } from '@buildflow/shared';

export type MailroomColumnId = MailroomStageId;

export type MailroomLaneApi = 'OPEN' | 'PACKAGING' | 'DISPATCHED' | 'PARTIAL_DISPATCHED';

export const MAILROOM_COLUMNS: Array<{
  column: MailroomColumnId;
  droppableId: string;
  laneApi?: MailroomLaneApi;
  title: string;
  subtitle: string;
  borderClass: string;
  headerClass: string;
  accentClass: string;
  acceptsDrop: boolean;
}> = [
  {
    column: 'po',
    droppableId: 'mailroom-col-po',
    title: 'PO',
    subtitle: 'New POs from WhatsApp, email, upload, quote, and manual orders',
    borderClass: 'border-sky-500/60',
    headerClass: 'bg-sky-500/10',
    accentClass: 'text-sky-700',
    acceptsDrop: false,
  },
  {
    column: 'to_be_dispatched',
    droppableId: 'mailroom-col-to-be-dispatched',
    laneApi: 'OPEN',
    title: 'To be Dispatched',
    subtitle: 'Confirmed POs, ready for packing',
    borderClass: 'border-amber-500/50',
    headerClass: 'bg-amber-500/10',
    accentClass: 'text-amber-700',
    acceptsDrop: true,
  },
  {
    column: 'packing',
    droppableId: 'mailroom-col-packing',
    laneApi: 'PACKAGING',
    title: 'Packing',
    subtitle: 'Ready to pack and ship (no outstanding partial balance)',
    borderClass: 'border-violet-500/50',
    headerClass: 'bg-violet-500/10',
    accentClass: 'text-violet-700',
    acceptsDrop: true,
  },
  {
    column: 'dispatched',
    droppableId: 'mailroom-col-dispatched',
    laneApi: 'DISPATCHED',
    title: 'Dispatched',
    subtitle: 'Confirmed shipments (full or partial qty)',
    borderClass: 'border-emerald-600/50',
    headerClass: 'bg-emerald-600/10',
    accentClass: 'text-emerald-700',
    acceptsDrop: true,
  },
  {
    column: 'partial_dispatched',
    droppableId: 'mailroom-col-partial-dispatched',
    laneApi: 'PARTIAL_DISPATCHED',
    title: 'Outstanding items',
    subtitle: 'Full PO when any line has balance left to ship',
    borderClass: 'border-amber-600/50',
    headerClass: 'bg-amber-600/10',
    accentClass: 'text-amber-800',
    acceptsDrop: true,
  },
];

export function mailroomColumnForDroppable(droppableId: string) {
  return MAILROOM_COLUMNS.find((c) => c.droppableId === droppableId);
}

export function isMailroomColumnDroppable(droppableId: string): boolean {
  return MAILROOM_COLUMNS.some((c) => c.droppableId === droppableId);
}

export function mailroomDragTransitionAllowed(from: MailroomColumnId, to: MailroomColumnId): boolean {
  return isMailroomStageTransitionAllowed(from, to);
}

export function inboundDraggableId(messageId: string): string {
  return `inbound-${messageId}`;
}

export function parseInboundDraggableId(baseId: string): string | null {
  if (!baseId.startsWith('inbound-')) return null;
  return baseId.slice('inbound-'.length);
}

export type MailroomBoardColumns = {
  openPos: MailroomPoCard[];
  yetToDispatch: MailroomPoCard[];
  partialDispatched: MailroomPoCard[];
  dispatched: MailroomPoCard[];
};

export function cardsForColumn(column: MailroomColumnId, board: MailroomBoardColumns): MailroomPoCard[] {
  if (column === 'po') return [];
  if (column === 'to_be_dispatched') return board.openPos;
  if (column === 'packing') return board.yetToDispatch;
  if (column === 'partial_dispatched') return board.partialDispatched ?? [];
  return board.dispatched;
}

/** Merge line rows from every board column for one sales order (checkout, quote, email, multi-lane POs). */
export function mailroomPoCardWithAllLines(
  board: MailroomBoardColumns,
  salesOrderId: string,
  preferColumn?: MailroomColumnId,
): MailroomPoCard | undefined {
  const base = findMailroomPoCard(board, salesOrderId, preferColumn);
  if (!base) return undefined;
  const byLine = new Map<string, MailroomBoardLine>();
  for (const col of MAILROOM_COLUMNS) {
    if (col.column === 'po') continue;
    const card = cardsForColumn(col.column, board).find((c) => c.salesOrderId === salesOrderId);
    if (!card) continue;
    for (const line of card.lines) {
      byLine.set(line.salesOrderLineId, line);
    }
  }
  if (byLine.size <= base.lines.length) return base;
  return { ...base, lines: [...byLine.values()] };
}

export function findMailroomPoCard(
  board: MailroomBoardColumns,
  salesOrderId: string,
  preferColumn?: MailroomColumnId,
): MailroomPoCard | undefined {
  if (preferColumn && preferColumn !== 'po') {
    const preferred = cardsForColumn(preferColumn, board).find((c) => c.salesOrderId === salesOrderId);
    if (preferred) return preferred;
  }
  for (const col of MAILROOM_COLUMNS) {
    if (col.column === 'po') continue;
    const hit = cardsForColumn(col.column, board).find((c) => c.salesOrderId === salesOrderId);
    if (hit) return hit;
  }
  return undefined;
}