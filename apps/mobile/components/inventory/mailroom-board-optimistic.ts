import type { ShipBySla } from '@buildflow/shared';
import { worstSla } from '@buildflow/shared';
import type {
  MailroomBoard,
  MailroomBoardLine,
  MailroomPoCard,
  MailroomLane,
} from '@/services/inbound-orders.queries';

const QTY_EPS = 0.0001;

export type MailroomLanePatchOptimistic = {
  lane: MailroomLane;
  salesOrderLineIds: string[];
  salesOrderIds: string[];
};

type ColumnKey = 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched';

const COLUMN_KEYS: ColumnKey[] = ['openPos', 'yetToDispatch', 'partialDispatched', 'dispatched'];

function cloneBoardColumns(board: MailroomBoard): Pick<MailroomBoard, ColumnKey> {
  return {
    openPos: (board.openPos ?? []).map(cloneCard),
    yetToDispatch: (board.yetToDispatch ?? []).map(cloneCard),
    partialDispatched: (board.partialDispatched ?? []).map(cloneCard),
    dispatched: (board.dispatched ?? []).map(cloneCard),
  };
}

const LANE_TO_COLUMN: Record<MailroomLane, ColumnKey> = {
  OPEN: 'openPos',
  PACKAGING: 'yetToDispatch',
  PARTIAL_DISPATCHED: 'partialDispatched',
  DISPATCHED: 'dispatched',
};

function mailroomLineInBoardColumn(
  column: MailroomLane,
  line: MailroomBoardLine,
  opts?: { poOnOutstandingLane?: boolean },
): boolean {
  const remainingQty = line.remainingQty;
  const hasActivePartialHold = Boolean(line.partialHold);
  const partialOutstanding =
    hasActivePartialHold || line.mailroomLane === 'PARTIAL_DISPATCHED';
  switch (column) {
    case 'OPEN':
      return line.mailroomLane === 'OPEN' && remainingQty > 0;
    case 'PACKAGING':
      if (remainingQty <= QTY_EPS || partialOutstanding) return false;
      return line.mailroomLane === 'PACKAGING';
    case 'PARTIAL_DISPATCHED':
      if (opts?.poOnOutstandingLane) {
        return remainingQty > QTY_EPS;
      }
      if (line.mailroomLane === 'PARTIAL_DISPATCHED') return true;
      return remainingQty > QTY_EPS && partialOutstanding;
    case 'DISPATCHED':
      return line.deliveredQty > 0;
    default:
      return false;
  }
}

function mergeCardsBySalesOrder(cards: MailroomPoCard[]): Map<string, MailroomPoCard> {
  const merged = new Map<string, MailroomPoCard>();
  for (const card of cards) {
    const prev = merged.get(card.salesOrderId);
    if (!prev) {
      merged.set(card.salesOrderId, {
        ...card,
        lines: card.lines.map((l) => ({ ...l })),
      });
      continue;
    }
    const byLine = new Map(prev.lines.map((l) => [l.salesOrderLineId, l]));
    for (const line of card.lines) {
      byLine.set(line.salesOrderLineId, { ...line });
    }
    prev.lines = [...byLine.values()];
  }
  return merged;
}

function finalizeCard(card: MailroomPoCard, lines: MailroomBoardLine[], lane: MailroomLane): MailroomPoCard | null {
  if (lines.length === 0) return null;
  let cardLines = lines;
  if (lane === 'DISPATCHED') {
    cardLines = lines.filter((ln) => ln.deliveredQty > QTY_EPS);
    if (cardLines.length === 0) return null;
  }
  const cardShipBy = cardLines.reduce(
    (min, ln) => (ln.shipBy < min ? ln.shipBy : min),
    cardLines[0]!.shipBy,
  );
  const cardSla = worstSla(cardLines.map((l) => l.sla)) as ShipBySla;
  const orderedTotal = cardLines.reduce((s, l) => s + l.orderedQty, 0);
  const deliveredTotal = cardLines.reduce((s, l) => s + l.deliveredQty, 0);
  const remainingTotal = cardLines.reduce((s, l) => s + l.remainingQty, 0);
  const fulfillmentPercent =
    orderedTotal > 0 ? Math.min(100, Math.round((deliveredTotal / orderedTotal) * 100)) : 0;
  const hasDelayedLine = cardLines.some((l) => l.partialHold?.delayed === true);
  return {
    ...card,
    shipBy: cardShipBy,
    sla: cardSla,
    lines: cardLines,
    lineCount: cardLines.length,
    dispatchedLineQty: deliveredTotal,
    remainingLineQty: remainingTotal,
    fulfillmentPercent,
    hasDelayedLine,
  };
}

function repartitionBoard(board: MailroomBoard): MailroomBoard {
  const allCards: MailroomPoCard[] = [];
  for (const key of COLUMN_KEYS) {
    allCards.push(...board[key]);
  }
  const merged = mergeCardsBySalesOrder(allCards);
  const columns: Record<ColumnKey, MailroomPoCard[]> = {
    openPos: [],
    yetToDispatch: [],
    partialDispatched: [],
    dispatched: [],
  };

  for (const card of merged.values()) {
    const poOnOutstandingLane = card.lines.some((l) => l.mailroomLane === 'PARTIAL_DISPATCHED');
    for (const lane of Object.keys(LANE_TO_COLUMN) as MailroomLane[]) {
      const colKey = LANE_TO_COLUMN[lane];
      const subset = card.lines.filter((line) =>
        mailroomLineInBoardColumn(lane, line, { poOnOutstandingLane }),
      );
      const next = finalizeCard(card, subset, lane);
      if (next) columns[colKey].push(next);
    }
  }

  return {
    ...board,
    ...columns,
    summary: recalcMailroomSummary(board.summary, columns, board.needsReview.length),
  };
}

function recalcMailroomSummary(
  prev: MailroomBoard['summary'],
  columns: Record<ColumnKey, MailroomPoCard[]>,
  needsReviewCount: number,
): MailroomBoard['summary'] {
  let openLineCount = 0;
  let packagingLineCount = 0;
  let partialLineCount = 0;
  let dispatchedLineCount = 0;
  let overduePartialItems = 0;
  let overdueLineCount = 0;
  let dueSoonCount = 0;

  for (const card of [...columns.openPos, ...columns.yetToDispatch, ...columns.partialDispatched]) {
    for (const ln of card.lines) {
      if (ln.mailroomLane === 'OPEN') openLineCount += 1;
      if (ln.mailroomLane === 'PACKAGING') packagingLineCount += 1;
      if (ln.mailroomLane === 'PARTIAL_DISPATCHED') partialLineCount += 1;
      if (ln.partialHold?.delayed) overduePartialItems += 1;
      if (ln.sla === 'overdue') overdueLineCount += 1;
      if (ln.sla === 'due_soon') dueSoonCount += 1;
    }
  }
  for (const card of columns.dispatched) {
    dispatchedLineCount += card.lines.length;
  }

  const openPos = columns.openPos;
  const yetToDispatch = columns.yetToDispatch;
  const partialDispatched = columns.partialDispatched;
  const dispatched = columns.dispatched;

  return {
    ...prev,
    totalActivePoCount:
      needsReviewCount +
      openPos.length +
      yetToDispatch.length +
      partialDispatched.length +
      dispatched.length,
    openPoCount: openPos.length,
    toBeDispatchedCount: openPos.length,
    packagingPoCount: yetToDispatch.length,
    packingCount: yetToDispatch.length,
    partialDispatchedCount: partialDispatched.length,
    dispatchedPoCount: dispatched.length,
    openLineCount,
    packagingLineCount,
    partialLineCount,
    dispatchedLineCount,
    overduePartialItems,
    overdueLineCount,
    dueSoonCount,
  };
}

/** Apply a lane PATCH to cached board data without waiting for GET /mailroom-board. */
export function applyMailroomLanePatchOptimistic(
  board: MailroomBoard,
  patch: MailroomLanePatchOptimistic,
): MailroomBoard {
  const lineIdSet = new Set(patch.salesOrderLineIds);
  const columns = cloneBoardColumns(board);
  const draft: MailroomBoard = { ...board, ...columns };

  for (const key of COLUMN_KEYS) {
    for (const card of draft[key] ?? []) {
      for (const line of card.lines) {
        if (lineIdSet.has(line.salesOrderLineId)) {
          line.mailroomLane = patch.lane;
          // Server clears partial holds when returning outstanding lines to Packing.
          if (patch.lane === 'PACKAGING') {
            line.partialHold = undefined;
          }
        }
      }
    }
  }

  return repartitionBoard(draft);
}

export type MailroomDispatchOptimisticInput = {
  salesOrderId: string;
  matches: Array<{ salesOrderLineId: string; quantity: number }>;
  partialReason?: {
    reasonCategory: string;
    explanation: string;
    expectedResolutionAt?: string | null;
  };
};

/** Mirror server `syncMailroomLanesAfterDispatch` + holds — all channels (checkout, quote, inbound). */
export function applyMailroomDispatchOptimistic(
  board: MailroomBoard,
  input: MailroomDispatchOptimisticInput,
): MailroomBoard {
  if (input.matches.length === 0) return board;
  const shipped = new Map(
    input.matches.map((m) => [m.salesOrderLineId, Math.max(0, m.quantity)] as const),
  );

  const columns = cloneBoardColumns(board);
  const draft: MailroomBoard = { ...board, ...columns };

  const touchLine = (line: MailroomBoardLine) => {
    const add = shipped.get(line.salesOrderLineId);
    if (add == null || add <= QTY_EPS) return;
    line.deliveredQty = Math.min(line.orderedQty, line.deliveredQty + add);
    line.remainingQty = Math.max(0, line.orderedQty - line.deliveredQty);
  };

  const orderLines: MailroomBoardLine[] = [];
  for (const key of COLUMN_KEYS) {
    for (const card of draft[key] ?? []) {
      if (card.salesOrderId !== input.salesOrderId) continue;
      for (const line of card.lines) {
        touchLine(line);
        orderLines.push(line);
      }
    }
  }
  if (orderLines.length === 0) return board;

  const anyOutstanding = orderLines.some((l) => l.remainingQty > QTY_EPS);
  const nowIso = new Date().toISOString();
  for (const line of orderLines) {
    if (line.remainingQty > QTY_EPS) {
      line.mailroomLane = 'PARTIAL_DISPATCHED';
      if (anyOutstanding && input.partialReason) {
        line.partialHold = {
          reasonCategory: input.partialReason.reasonCategory,
          explanation: input.partialReason.explanation,
          partialSinceAt: nowIso,
          outstandingDays: 0,
          delayed: false,
          expectedResolutionAt: input.partialReason.expectedResolutionAt ?? null,
          assignedTo: null,
        };
      }
    } else if (line.deliveredQty > QTY_EPS) {
      line.mailroomLane = 'DISPATCHED';
      line.partialHold = undefined;
    }
  }

  return repartitionBoard(draft);
}

function cloneCard(card: MailroomPoCard): MailroomPoCard {
  return { ...card, lines: card.lines.map((l) => ({ ...l })) };
}