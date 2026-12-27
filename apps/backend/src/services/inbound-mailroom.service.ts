/**
 * Enterprise IM — PO mailroom kanban (open → packaging → dispatched).
 */
import { randomUUID } from 'crypto';
import type { MailroomLane, Prisma } from '@prisma/client';
import {
  addCalendarDays,
  dateOnlyFromDate,
  parseDateOnlyToDate,
  shipBySla,
  worstSla,
  todayDateOnly,
  DEFAULT_PO_SHIP_BY_DAYS,
  type ShipBySla,
  type ConfirmMailroomDispatchInput,
  type ExternalInvoiceUploadInput,
  type PatchMailroomLaneInput,
  type PatchMailroomShipByInput,
  type PatchMailroomPartialReasonInput,
  type MailroomBoardFilterInput,
  type MailroomBoardQueryInput,
  mailroomPartialAgingTier,
  CHECKOUT_MAILROOM_NOTES_MARKER,
} from '@buildflow/shared';
import {
  applyPartialHoldsForLines,
  assertMailroomLaneTransition,
  partialHoldToView,
  patchPartialReasonForLine,
  type PartialHoldView,
} from './mailroom-partial-hold.service';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import { assertProjectAccess } from '../middleware/project-access.middleware';
import { getDefaultProjectId } from './module-gate.service';
import {
  createDeliveryRun,
  dispatchDeliveryRun,
  cancelDeliveryRun,
  listOpenShipments,
  listOpenShipmentsForBoard,
  type OpenShipmentRow,
} from './delivery-run.service';
import { assertFleetVehicleForCompany } from './fleet-vehicle.service';
import {
  parseLlmJsonPayload,
  prepareInboundUploadForLlm,
  runInboundDocumentLlm,
} from './inbound-document-llm.util';

const VEHICLE_CODE = 'V1';
const QTY_EPS = 0.0001;

/** Fully dispatched mailroom SOs are marked DELIVERED but must remain on the Dispatched lane. */
function salesOrderVisibleOnMailroomBoard(so: { status: string } | null | undefined): boolean {
  if (!so) return false;
  return so.status === 'CONFIRMED' || so.status === 'DELIVERED';
}

const MAILROOM_ACCEPTED_PAGE_SIZE = 200;
const MAILROOM_INCOMING_PAGE_SIZE = 50;
const MAILROOM_BOARD_MAX_ACCEPTED = 10_000;
const MAILROOM_BOARD_MAX_INCOMING = 2_000;
const MAILROOM_INCOMING_STATUSES = ['NEEDS_REVIEW', 'FAILED', 'EXTRACTING', 'RECEIVED'] as const;

/** Lane repair on every GET dominated transition latency (serial ensureMailroom per row). */
const MAILROOM_BOARD_REPAIR_COOLDOWN_MS = 90_000;
const mailroomBoardRepairAt = new Map<string, number>();

async function maybeRepairMailroomBoardOnLoad(companyId: string, projectId: string, force: boolean) {
  if (!force) {
    const last = mailroomBoardRepairAt.get(companyId) ?? 0;
    if (Date.now() - last < MAILROOM_BOARD_REPAIR_COOLDOWN_MS) return;
  }
  const { repairInternalPoMailroomQueue } = await import('./internal-po-mailroom.service');
  await Promise.all([
    repairInternalPoMailroomQueue(companyId, projectId),
    repairAcceptedCustomerPoMailroomLanes(companyId),
    repairCheckoutMailroomLanes(companyId),
  ]).catch(() => undefined);
  mailroomBoardRepairAt.set(companyId, Date.now());
}

export function formatMailroomBoardCursor(receivedAt: Date, id: string): string {
  return `${receivedAt.toISOString()}|${id}`;
}

export function parseMailroomBoardCursor(raw: string): { receivedAt: Date; id: string } {
  const pipe = raw.lastIndexOf('|');
  if (pipe <= 0) throw ApiError.badRequest('Invalid mailroom board cursor');
  const receivedAt = new Date(raw.slice(0, pipe));
  const id = raw.slice(pipe + 1);
  if (Number.isNaN(receivedAt.getTime()) || !id) {
    throw ApiError.badRequest('Invalid mailroom board cursor');
  }
  return { receivedAt, id };
}

function acceptedInboundCursorWhere(
  cursor: { receivedAt: Date; id: string },
): Prisma.InboundOrderMessageWhereInput {
  return {
    OR: [
      { receivedAt: { gt: cursor.receivedAt } },
      { receivedAt: cursor.receivedAt, id: { gt: cursor.id } },
    ],
  };
}

function incomingCursorWhere(
  cursor: { receivedAt: Date; id: string },
): Prisma.InboundOrderMessageWhereInput {
  return {
    OR: [
      { receivedAt: { lt: cursor.receivedAt } },
      { receivedAt: cursor.receivedAt, id: { lt: cursor.id } },
    ],
  };
}

async function resolveProject(companyId: string, userId: string, role: string) {
  const projectId = await getDefaultProjectId(companyId);
  if (!projectId) throw ApiError.forbidden('This feature is not available on your plan.');
  await assertProjectAccess(companyId, userId, role as never, projectId);
  return projectId;
}

async function defaultShipByDays(companyId: string): Promise<number> {
  const row = await prisma.company.findUnique({ where: { id: companyId }, select: { reportSettings: true } });
  const settings = (row?.reportSettings ?? {}) as Record<string, unknown>;
  const mailroom = settings.poMailroom as { defaultShipByDays?: number } | undefined;
  const n = mailroom?.defaultShipByDays;
  if (typeof n === 'number' && n >= 1 && n <= 30) return Math.floor(n);
  return DEFAULT_PO_SHIP_BY_DAYS;
}

function lineShipByDate(
  linePromised: Date | null | undefined,
  soExpected: Date | null | undefined,
  inboundReceived: Date,
  defaultDays: number,
): string {
  if (linePromised) return dateOnlyFromDate(linePromised);
  if (soExpected) return dateOnlyFromDate(soExpected);
  return addCalendarDays(dateOnlyFromDate(inboundReceived), defaultDays);
}

export async function ensureSalesOrderDefaultShipBy(
  companyId: string,
  salesOrderId: string,
  inboundReceivedAt: Date,
): Promise<void> {
  const so = await prisma.salesOrder.findFirst({
    where: { id: salesOrderId, companyId },
    select: { expectedDelivery: true },
  });
  if (!so || so.expectedDelivery) return;
  const days = await defaultShipByDays(companyId);
  const shipBy = addCalendarDays(dateOnlyFromDate(inboundReceivedAt), days);
  await prisma.salesOrder.update({
    where: { id: salesOrderId },
    data: { expectedDelivery: parseDateOnlyToDate(shipBy) },
  });
}

export async function ensureMailroomLinesOnAccept(
  companyId: string,
  salesOrderId: string,
  inboundReceivedAt: Date,
): Promise<void> {
  await prisma.salesOrderLine.updateMany({
    where: { salesOrderId, salesOrder: { companyId } },
    data: { mailroomOpenAt: inboundReceivedAt },
  });
}

/** Heal ACCEPTED WhatsApp/email/upload POs so board qty and lanes stay consistent (idempotent). */
export async function repairAcceptedCustomerPoMailroomLanes(
  companyId: string,
  limit = 50,
): Promise<void> {
  const rows = await prisma.inboundOrderMessage.findMany({
    where: {
      companyId,
      status: 'ACCEPTED',
      channel: { in: ['WHATSAPP', 'EMAIL', 'UPLOAD'] },
      salesOrderId: { not: null },
      salesOrder: { status: { in: ['CONFIRMED', 'DELIVERED'] } },
    },
    take: limit,
    orderBy: { receivedAt: 'desc' },
    select: { salesOrderId: true, receivedAt: true },
  });
  for (const row of rows) {
    if (!row.salesOrderId) continue;
    await ensureMailroomLinesOnAccept(companyId, row.salesOrderId, row.receivedAt);
  }
}

/** Checkout mailroom queue SOs are not inbound rows — stamp mailroom open time for the board. */
export async function repairCheckoutMailroomLanes(companyId: string, limit = 50): Promise<void> {
  const orders = await prisma.salesOrder.findMany({
    where: {
      companyId,
      status: { in: ['CONFIRMED', 'DELIVERED'] },
      notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER },
    },
    take: limit,
    orderBy: { createdAt: 'desc' },
    select: { id: true, orderDate: true, createdAt: true },
  });
  for (const so of orders) {
    await ensureMailroomLinesOnAccept(companyId, so.id, so.orderDate ?? so.createdAt);
  }
}

/** Compare PO and catalogue unit rates without allowing NaN/Infinity to pass. */
export function isMailroomPoPriceAligned(
  poRate: number,
  catalogueRate: number,
  tolerance = 0.01,
): boolean {
  return (
    Number.isFinite(poRate) &&
    Number.isFinite(catalogueRate) &&
    catalogueRate > 0 &&
    Math.abs(poRate - catalogueRate) <= tolerance
  );
}

type BoardLine = {
  salesOrderLineId: string;
  itemName: string;
  remainingQty: number;
  unit: string;
  reservedQty: number;
  shipBy: string;
  sla: ShipBySla;
  mailroomLane: MailroomLane;
  deliveredQty: number;
  orderedQty: number;
  rate: number;
  partialHold?: PartialHoldView;
};

type BoardCard = {
  inboundId: string | null;
  salesOrderId: string;
  soNumber: string;
  customerName: string;
  channel: string;
  externalPoNumber: string | null;
  receivedAt: string;
  shipBy: string;
  sla: ShipBySla;
  lines: BoardLine[];
  lineCount: number;
  dispatchedLineQty: number;
  remainingLineQty: number;
  fulfillmentPercent: number;
  hasDelayedLine: boolean;
};

type InboundWithSo = {
  id: string;
  channel: string;
  receivedAt: Date;
  extractJson: unknown;
  salesOrder: {
    id: string;
    soNumber: string;
    customerName: string;
    status: string;
    expectedDelivery: Date | null;
    lines: Array<{
      id: string;
      itemName: string;
      unit: string;
      mailroomLane: MailroomLane;
      promisedShipBy: Date | null;
      quantity: { toString(): string } | number;
      rate: { toString(): string } | number;
      deliveredQty: { toString(): string } | number;
    }>;
  } | null;
};

export type MailroomLineQtySnapshot = {
  id: string;
  quantity: number;
  deliveredQty: number;
};

/** Lines that will still have PO balance after this dispatch (includes unselected outstanding lines). */
export function projectedOutstandingLineIds(
  lines: MailroomLineQtySnapshot[],
  dispatchQtyByLineId: Map<string, number>,
): string[] {
  const outstandingIds: string[] = [];
  for (const line of lines) {
    const dispatchQty = dispatchQtyByLineId.get(line.id) ?? 0;
    const outstanding = Number(line.quantity) - Number(line.deliveredQty) - dispatchQty;
    if (outstanding < -QTY_EPS) {
      throw ApiError.badRequest('Dispatched quantity exceeds the outstanding PO quantity');
    }
    if (outstanding > QTY_EPS) outstandingIds.push(line.id);
  }
  return outstandingIds;
}

/** @internal Unit tests — lane targets after dispatch qty is applied on SO lines. */
export function classifyMailroomLanesAfterDispatch(
  lines: Array<{ id: string; quantity: number; deliveredQty: number }>,
): { partialLineIds: string[]; dispatchedLineIds: string[]; anyOutstanding: boolean } {
  const partialLineIds: string[] = [];
  const dispatchedLineIds: string[] = [];
  let anyOutstanding = false;
  for (const line of lines) {
    const remaining = Number(line.quantity) - Number(line.deliveredQty);
    if (remaining > QTY_EPS) {
      anyOutstanding = true;
      partialLineIds.push(line.id);
    } else {
      dispatchedLineIds.push(line.id);
    }
  }
  return { partialLineIds, dispatchedLineIds, anyOutstanding };
}

const MAILROOM_LANE_ELIGIBLE = ['OPEN', 'PACKAGING', 'PARTIAL_DISPATCHED'] as const;

type MailroomDispatchDb = Pick<
  Prisma.TransactionClient,
  'salesOrderLine' | 'salesOrderLinePartialHold'
>;

/** Lane + partial-hold cleanup after deliveredQty changes. Runs outside the dispatch tx when possible. */
async function syncMailroomLanesAfterDispatch(
  db: MailroomDispatchDb,
  companyId: string,
  salesOrderId: string,
  dispatchedAt: Date,
): Promise<{ anyOutstanding: boolean }> {
  const soLines = await db.salesOrderLine.findMany({
    where: { salesOrderId, salesOrder: { companyId } },
    select: { id: true, quantity: true, deliveredQty: true },
  });
  const { partialLineIds, dispatchedLineIds, anyOutstanding } = classifyMailroomLanesAfterDispatch(
    soLines.map((line) => ({
      id: line.id,
      quantity: Number(line.quantity),
      deliveredQty: Number(line.deliveredQty),
    })),
  );
  const laneEligible = {
    salesOrderId,
    salesOrder: { companyId },
    mailroomLane: { in: [...MAILROOM_LANE_ELIGIBLE] },
  };
  if (partialLineIds.length > 0) {
    await db.salesOrderLine.updateMany({
      where: { id: { in: partialLineIds }, ...laneEligible },
      data: { mailroomLane: 'PARTIAL_DISPATCHED' },
    });
  }
  if (dispatchedLineIds.length > 0) {
    await db.salesOrderLine.updateMany({
      where: { id: { in: dispatchedLineIds }, ...laneEligible },
      data: { mailroomLane: 'DISPATCHED' },
    });
    await db.salesOrderLinePartialHold.updateMany({
      where: {
        companyId,
        salesOrderLineId: { in: dispatchedLineIds },
        active: true,
      },
      data: { active: false, clearedAt: dispatchedAt },
    });
  }
  return { anyOutstanding };
}

export function mailroomLineInBoardColumn(
  column: MailroomLane,
  line: { mailroomLane: MailroomLane; deliveredQty: { toString(): string } | number },
  remainingQty: number,
  opts?: { hasActivePartialHold?: boolean },
): boolean {
  const delivered = Number(line.deliveredQty);
  const partialOutstanding =
    opts?.hasActivePartialHold === true || line.mailroomLane === 'PARTIAL_DISPATCHED';
  switch (column) {
    case 'OPEN':
      return line.mailroomLane === 'OPEN' && remainingQty > 0;
    case 'PACKAGING':
      // Balance after partial dispatch lives on Partial Dispatched — never duplicate the PO in Packing.
      if (remainingQty <= 0.0001 || partialOutstanding) return false;
      return line.mailroomLane === 'PACKAGING';
    case 'PARTIAL_DISPATCHED':
      // After a partial ship the whole PO is tracked here (including fully shipped lines on the order).
      if (line.mailroomLane === 'PARTIAL_DISPATCHED') return true;
      return remainingQty > 0.0001 && partialOutstanding;
    case 'DISPATCHED':
      // Partial ships: same line can appear here (shipped qty) and in PARTIAL_DISPATCHED (balance).
      return delivered > 0;
    default:
      return false;
  }
}

function assembleBoardCard(
  row: InboundWithSo,
  so: NonNullable<InboundWithSo['salesOrder']>,
  extract: { externalPoNumber?: string | null } | null,
  lines: BoardLine[],
  lane: MailroomLane,
): BoardCard | null {
  if (lines.length === 0) return null;
  let cardLines = lines;
  if (lane === 'DISPATCHED') {
    const shippedOnly = lines.filter((ln) => ln.deliveredQty > 0.0001);
    if (shippedOnly.length === 0) return null;
    cardLines = shippedOnly;
  }

  const cardShipBy = cardLines.reduce((min, ln) => (ln.shipBy < min ? ln.shipBy : min), cardLines[0]!.shipBy);
  const cardSla = worstSla(cardLines.map((l) => l.sla));
  const orderedTotal = cardLines.reduce((s, l) => s + l.orderedQty, 0);
  const deliveredTotal = cardLines.reduce((s, l) => s + l.deliveredQty, 0);
  const remainingTotal = cardLines.reduce((s, l) => s + l.remainingQty, 0);
  const fulfillmentPercent =
    orderedTotal > 0 ? Math.min(100, Math.round((deliveredTotal / orderedTotal) * 100)) : 0;
  const hasDelayedLine = cardLines.some((l) => l.partialHold?.delayed === true);

  return {
    inboundId: row.id || null,
    salesOrderId: so.id,
    soNumber: so.soNumber,
    customerName: so.customerName,
    channel: row.channel,
    externalPoNumber: extract?.externalPoNumber ?? null,
    receivedAt: row.receivedAt.toISOString(),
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

const MAILROOM_BOARD_LANES: MailroomLane[] = ['OPEN', 'PACKAGING', 'PARTIAL_DISPATCHED', 'DISPATCHED'];

function buildCardsForLane(
  inboundAccepted: InboundWithSo[],
  openByLineId: Map<string, OpenShipmentRow>,
  lane: MailroomLane,
  today: string,
  defaultDays: number,
  holdByLineId: Map<string, PartialHoldView>,
): BoardCard[] {
  return buildAllMailroomBoardColumns(
    inboundAccepted,
    [],
    openByLineId,
    today,
    defaultDays,
    holdByLineId,
  )[laneColumnKey(lane)];
}

function laneColumnKey(lane: MailroomLane): 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched' {
  switch (lane) {
    case 'OPEN':
      return 'openPos';
    case 'PACKAGING':
      return 'yetToDispatch';
    case 'PARTIAL_DISPATCHED':
      return 'partialDispatched';
  }
  return 'dispatched';
}

export type MailroomBoardColumns = {
  openPos: BoardCard[];
  yetToDispatch: BoardCard[];
  partialDispatched: BoardCard[];
  dispatched: BoardCard[];
};

type CheckoutSoForBoard = NonNullable<InboundWithSo['salesOrder']> & {
  orderDate: Date;
  createdAt: Date;
};

async function loadCheckoutMailroomSalesOrders(
  companyId: string,
  _projectId: string,
): Promise<CheckoutSoForBoard[]> {
  const linked = await prisma.inboundOrderMessage.findMany({
    where: { companyId, status: 'ACCEPTED', salesOrderId: { not: null } },
    select: { salesOrderId: true },
  });
  const exclude = new Set(linked.map((r) => r.salesOrderId!).filter(Boolean));

  const orders = await prisma.salesOrder.findMany({
    where: {
      companyId,
      status: { in: ['CONFIRMED', 'DELIVERED'] },
      notes: { contains: CHECKOUT_MAILROOM_NOTES_MARKER },
    },
    include: { lines: true },
    orderBy: { createdAt: 'desc' },
    take: MAILROOM_BOARD_MAX_ACCEPTED,
  });
  return orders.filter((o) => !exclude.has(o.id)) as CheckoutSoForBoard[];
}

function appendMailroomCardsForSalesOrder(
  row: InboundWithSo,
  columns: MailroomBoardColumns,
  openByLineId: Map<string, OpenShipmentRow>,
  today: string,
  defaultDays: number,
  holdByLineId: Map<string, PartialHoldView>,
): void {
  const so = row.salesOrder;
  if (!so || !salesOrderVisibleOnMailroomBoard(so)) return;

  const extract = row.extractJson as { externalPoNumber?: string | null } | null;
  const poOnOutstandingLane = so.lines.some((sol) => sol.mailroomLane === 'PARTIAL_DISPATCHED');
  const byLane = new Map<MailroomLane, BoardLine[]>();
  for (const lane of MAILROOM_BOARD_LANES) {
    byLane.set(lane, []);
  }

  for (const sol of so.lines) {
    const open = openByLineId.get(sol.id);
    const orderedQty = Number(sol.quantity);
    const deliveredQtyLine = Number(sol.deliveredQty);
    const reservedQty = open?.reservedQty ?? 0;
    const remainingQty =
      open?.remainingQty ??
      Math.max(0, orderedQty - deliveredQtyLine - reservedQty);
    const hasActivePartialHold = holdByLineId.has(sol.id);
    const shipBy = lineShipByDate(sol.promisedShipBy, so.expectedDelivery, row.receivedAt, defaultDays);
    const boardLine: BoardLine = {
      salesOrderLineId: sol.id,
      itemName: sol.itemName,
      remainingQty,
      unit: sol.unit,
      reservedQty: open?.reservedQty ?? 0,
      shipBy,
      sla: shipBySla(shipBy, today),
      mailroomLane: sol.mailroomLane,
      deliveredQty: Number(sol.deliveredQty),
      orderedQty: Number(sol.quantity),
      rate: Number(sol.rate),
      partialHold: holdByLineId.get(sol.id),
    };

    for (const lane of MAILROOM_BOARD_LANES) {
      if (lane === 'PARTIAL_DISPATCHED' && poOnOutstandingLane) {
        if (remainingQty <= QTY_EPS) continue;
      } else if (!mailroomLineInBoardColumn(lane, sol, remainingQty, { hasActivePartialHold })) {
        continue;
      }
      byLane.get(lane)!.push(boardLine);
    }
  }

  for (const lane of MAILROOM_BOARD_LANES) {
    const card = assembleBoardCard(row, so, extract, byLane.get(lane)!, lane);
    if (card) columns[laneColumnKey(lane)].push(card);
  }
}

function buildAllMailroomBoardColumns(
  inboundAccepted: InboundWithSo[],
  checkoutOrders: CheckoutSoForBoard[],
  openByLineId: Map<string, OpenShipmentRow>,
  today: string,
  defaultDays: number,
  holdByLineId: Map<string, PartialHoldView>,
): MailroomBoardColumns {
  const columns: MailroomBoardColumns = {
    openPos: [],
    yetToDispatch: [],
    partialDispatched: [],
    dispatched: [],
  };

  for (const row of inboundAccepted) {
    appendMailroomCardsForSalesOrder(row, columns, openByLineId, today, defaultDays, holdByLineId);
  }

  for (const so of checkoutOrders) {
    const receivedAt = so.orderDate ?? so.createdAt;
    const row: InboundWithSo = {
      id: '',
      channel: 'CHECKOUT',
      receivedAt,
      extractJson: null,
      salesOrder: {
        id: so.id,
        soNumber: so.soNumber,
        customerName: so.customerName,
        status: so.status,
        expectedDelivery: so.expectedDelivery,
        lines: so.lines,
      },
    };
    appendMailroomCardsForSalesOrder(row, columns, openByLineId, today, defaultDays, holdByLineId);
  }

  return columns;
}

/** @internal Integration/unit tests for Outstanding-items PO summaries (Phase 1). */
export function buildMailroomBoardCardsForLaneForTest(
  inboundAccepted: InboundWithSo[],
  openByLineId: Map<string, OpenShipmentRow>,
  lane: MailroomLane,
  today: string,
  defaultDays: number,
  holdByLineId: Map<string, PartialHoldView>,
): BoardCard[] {
  return buildCardsForLane(inboundAccepted, openByLineId, lane, today, defaultDays, holdByLineId);
}

/** @internal Unit tests — single-pass vs per-lane builder parity. */
export function buildAllMailroomBoardColumnsForTest(
  inboundAccepted: InboundWithSo[],
  openByLineId: Map<string, OpenShipmentRow>,
  today: string,
  defaultDays: number,
  holdByLineId: Map<string, PartialHoldView>,
): MailroomBoardColumns {
  return buildAllMailroomBoardColumns(
    inboundAccepted,
    [],
    openByLineId,
    today,
    defaultDays,
    holdByLineId,
  );
}

type InboundExtractPreview = {
  customerName?: string | null;
  externalPoNumber?: string | null;
  lineCount: number;
  itemPreview: string[];
};

export function mailroomIncomingPreviewFromExtract(extractJson: unknown): InboundExtractPreview {
  const empty: InboundExtractPreview = { customerName: null, externalPoNumber: null, lineCount: 0, itemPreview: [] };
  if (!extractJson || typeof extractJson !== 'object') return empty;
  const e = extractJson as Record<string, unknown>;
  const lines = Array.isArray(e.lines) ? e.lines : [];
  const descriptions = lines
    .map((row) => {
      if (!row || typeof row !== 'object') return null;
      const d = (row as { description?: string }).description;
      return typeof d === 'string' && d.trim() ? d.trim() : null;
    })
    .filter((d): d is string => Boolean(d))
    .slice(0, 3);
  return {
    customerName: typeof e.customerName === 'string' ? e.customerName : null,
    externalPoNumber: typeof e.externalPoNumber === 'string' ? e.externalPoNumber : null,
    lineCount: lines.length,
    itemPreview: descriptions,
  };
}

function cardHasDueSoonUrgency(card: BoardCard): boolean {
  if (card.sla === 'due_soon') return true;
  return card.lines.some((l) => l.remainingQty > 0.0001 && l.sla === 'due_soon');
}

function cardHasOverdueOutstanding(card: BoardCard): boolean {
  const remaining = card.remainingLineQty ?? 0;
  if (remaining <= 0.0001) return false;
  if (card.sla === 'overdue') return true;
  return card.lines.some((l) => l.remainingQty > 0.0001 && l.sla === 'overdue');
}

function cardHasPartialAging(card: BoardCard): boolean {
  return card.lines.some((l) => {
    const hold = l.partialHold;
    if (!hold || l.remainingQty <= 0.0001) return false;
    const tier = mailroomPartialAgingTier(hold.outstandingDays);
    return tier === 'aging' || tier === 'delayed' || hold.delayed;
  });
}

function mailroomCardMatchesFilters(
  card: BoardCard,
  row: InboundWithSo,
  filters: MailroomBoardFilterInput | undefined,
): boolean {
  if (!filters) return true;
  if (filters.q?.trim()) {
    const q = filters.q.trim().toLowerCase();
    const hay = [
      card.soNumber,
      card.externalPoNumber ?? '',
      card.customerName,
      ...card.lines.map((l) => l.itemName),
    ]
      .join(' ')
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (filters.channel && filters.channel !== 'ALL' && row.channel !== filters.channel) return false;
  if (filters.customers?.length && !filters.customers.includes(card.customerName)) return false;
  if (filters.receivedFrom && card.receivedAt.slice(0, 10) < filters.receivedFrom) return false;
  if (filters.receivedTo && card.receivedAt.slice(0, 10) > filters.receivedTo) return false;
  if (filters.delayedOnly && !card.hasDelayedLine) return false;
  if (filters.partialAgingOnly && !cardHasPartialAging(card)) return false;
  if (filters.dueSoonOnly && !cardHasDueSoonUrgency(card)) return false;
  if (filters.overdueOnly && !cardHasOverdueOutstanding(card)) return false;
  if (filters.shipByFrom && card.shipBy.slice(0, 10) < filters.shipByFrom) return false;
  if (filters.shipByTo && card.shipBy.slice(0, 10) > filters.shipByTo) return false;
  if (filters.reasonCategory) {
    const hit = card.lines.some((l) => l.partialHold?.reasonCategory === filters.reasonCategory);
    if (!hit) return false;
  }
  return true;
}

/** Exported for unit tests (board filter predicates). */
export function mailroomBoardCardPassesFiltersForTest(
  card: BoardCard,
  filters: MailroomBoardFilterInput,
): boolean {
  const stubRow = { channel: card.channel } as InboundWithSo;
  return mailroomCardMatchesFilters(card, stubRow, filters);
}

function collectMailroomCustomerNames(
  needsReview: Array<{ customerName?: string | null }>,
  ...columns: BoardCard[][]
): string[] {
  const names = new Set<string>();
  for (const row of needsReview) {
    const n = row.customerName?.trim();
    if (n) names.add(n);
  }
  for (const col of columns) {
    for (const card of col) {
      const n = card.customerName?.trim();
      if (n) names.add(n);
    }
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

function filterCards(
  cards: BoardCard[],
  inboundBySoId: Map<string, InboundWithSo>,
  filters: MailroomBoardFilterInput | undefined,
): BoardCard[] {
  if (!filters) return cards;
  return cards.filter((c) => {
    const row = inboundBySoId.get(c.salesOrderId) ?? ({ channel: c.channel } as InboundWithSo);
    return mailroomCardMatchesFilters(c, row, filters);
  });
}

const incomingBoardSelect = {
  id: true,
  channel: true,
  subject: true,
  status: true,
  receivedAt: true,
  fromPhone: true,
  fromAddress: true,
  extractJson: true,
} as const;

type IncomingBoardRow = Prisma.InboundOrderMessageGetPayload<{ select: typeof incomingBoardSelect }>;

type MailroomBoardPageLoad<T> = {
  rows: T[];
  hasMore: boolean;
  nextCursor: string | null;
  truncated: boolean;
};

async function loadAcceptedInboundForBoard(
  companyId: string,
  opts: {
    pageSize: number;
    maxRows: number;
    singlePage: boolean;
    startCursor?: string;
  },
): Promise<MailroomBoardPageLoad<InboundWithSo>> {
  const include = { salesOrder: { include: { lines: true } } } as const;
  const baseWhere: Prisma.InboundOrderMessageWhereInput = {
    companyId,
    status: 'ACCEPTED',
    salesOrderId: { not: null },
  };

  if (opts.singlePage) {
    const cursor = opts.startCursor ? parseMailroomBoardCursor(opts.startCursor) : undefined;
    const where: Prisma.InboundOrderMessageWhereInput = cursor
      ? { ...baseWhere, AND: [acceptedInboundCursorWhere(cursor)] }
      : baseWhere;
    const page = await prisma.inboundOrderMessage.findMany({
      where,
      include,
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: opts.pageSize + 1,
    });
    const hasMore = page.length > opts.pageSize;
    const rows = page.slice(0, opts.pageSize) as InboundWithSo[];
    const last = rows[rows.length - 1];
    return {
      rows,
      hasMore,
      nextCursor: hasMore && last ? formatMailroomBoardCursor(last.receivedAt, last.id) : null,
      truncated: false,
    };
  }

  const rows: InboundWithSo[] = [];
  let cursor: { receivedAt: Date; id: string } | undefined = opts.startCursor
    ? parseMailroomBoardCursor(opts.startCursor)
    : undefined;
  let sourceExhausted = false;

  while (rows.length < opts.maxRows) {
    const take = Math.min(opts.pageSize, opts.maxRows - rows.length);
    const where: Prisma.InboundOrderMessageWhereInput = cursor
      ? { ...baseWhere, AND: [acceptedInboundCursorWhere(cursor)] }
      : baseWhere;
    const page = await prisma.inboundOrderMessage.findMany({
      where,
      include,
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take,
    });
    if (page.length === 0) {
      sourceExhausted = true;
      break;
    }
    rows.push(...(page as InboundWithSo[]));
    const last = page[page.length - 1]!;
    cursor = { receivedAt: last.receivedAt, id: last.id };
    if (page.length < opts.pageSize) {
      sourceExhausted = true;
      break;
    }
  }

  const truncated = !sourceExhausted && rows.length >= opts.maxRows;
  const last = rows[rows.length - 1];
  return {
    rows,
    hasMore: truncated,
    nextCursor: truncated && last ? formatMailroomBoardCursor(last.receivedAt, last.id) : null,
    truncated,
  };
}

async function loadIncomingForBoard(
  companyId: string,
  opts: {
    pageSize: number;
    maxRows: number;
    singlePage: boolean;
    startCursor?: string;
  },
): Promise<MailroomBoardPageLoad<IncomingBoardRow>> {
  const baseWhere: Prisma.InboundOrderMessageWhereInput = {
    companyId,
    status: { in: [...MAILROOM_INCOMING_STATUSES] },
  };

  if (opts.singlePage) {
    const cursor = opts.startCursor ? parseMailroomBoardCursor(opts.startCursor) : undefined;
    const where: Prisma.InboundOrderMessageWhereInput = cursor
      ? { ...baseWhere, AND: [incomingCursorWhere(cursor)] }
      : baseWhere;
    const page = await prisma.inboundOrderMessage.findMany({
      where,
      select: incomingBoardSelect,
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: opts.pageSize + 1,
    });
    const hasMore = page.length > opts.pageSize;
    const rows = page.slice(0, opts.pageSize);
    const last = rows[rows.length - 1];
    return {
      rows,
      hasMore,
      nextCursor: hasMore && last ? formatMailroomBoardCursor(last.receivedAt, last.id) : null,
      truncated: false,
    };
  }

  const rows: IncomingBoardRow[] = [];
  let cursor: { receivedAt: Date; id: string } | undefined = opts.startCursor
    ? parseMailroomBoardCursor(opts.startCursor)
    : undefined;
  let sourceExhausted = false;

  while (rows.length < opts.maxRows) {
    const take = Math.min(opts.pageSize, opts.maxRows - rows.length);
    const where: Prisma.InboundOrderMessageWhereInput = cursor
      ? { ...baseWhere, AND: [incomingCursorWhere(cursor)] }
      : baseWhere;
    const page = await prisma.inboundOrderMessage.findMany({
      where,
      select: incomingBoardSelect,
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take,
    });
    if (page.length === 0) {
      sourceExhausted = true;
      break;
    }
    rows.push(...page);
    const last = page[page.length - 1]!;
    cursor = { receivedAt: last.receivedAt, id: last.id };
    if (page.length < opts.pageSize) {
      sourceExhausted = true;
      break;
    }
  }

  const truncated = !sourceExhausted && rows.length >= opts.maxRows;
  const last = rows[rows.length - 1];
  return {
    rows,
    hasMore: truncated,
    nextCursor: truncated && last ? formatMailroomBoardCursor(last.receivedAt, last.id) : null,
    truncated,
  };
}

export async function getMailroomBoard(
  companyId: string,
  userId: string,
  role: string,
  query?: MailroomBoardQueryInput,
) {
  const projectId = await resolveProject(companyId, userId, role);
  const skipRepair = query?.skipRepair === true;
  const forceRepair = query?.repairBoard === true;
  if (!skipRepair) {
    await maybeRepairMailroomBoardOnLoad(companyId, projectId, forceRepair);
  }
  const today = todayDateOnly();
  const defaultDays = await defaultShipByDays(companyId);

  const {
    singlePage,
    acceptedLimit,
    incomingLimit,
    acceptedCursor,
    incomingCursor,
    ...filters
  } = query ?? {};

  const cardFilters = filters as MailroomBoardFilterInput;
  const pageMode = singlePage === true;
  const acceptedPageSize = acceptedLimit ?? MAILROOM_ACCEPTED_PAGE_SIZE;
  const incomingPageSize = incomingLimit ?? MAILROOM_INCOMING_PAGE_SIZE;

  const [
    acceptedInboundTotal,
    incomingTotal,
    acceptedLoad,
    incomingLoad,
  ] = await Promise.all([
    prisma.inboundOrderMessage.count({
      where: { companyId, status: 'ACCEPTED', salesOrderId: { not: null } },
    }),
    prisma.inboundOrderMessage.count({
      where: { companyId, status: { in: [...MAILROOM_INCOMING_STATUSES] } },
    }),
    loadAcceptedInboundForBoard(companyId, {
      pageSize: acceptedPageSize,
      maxRows: MAILROOM_BOARD_MAX_ACCEPTED,
      singlePage: pageMode,
      startCursor: acceptedCursor,
    }),
    loadIncomingForBoard(companyId, {
      pageSize: incomingPageSize,
      maxRows: MAILROOM_BOARD_MAX_INCOMING,
      singlePage: pageMode,
      startCursor: incomingCursor,
    }),
  ]);

  const inboundAccepted = acceptedLoad.rows;
  const checkoutOrders = await loadCheckoutMailroomSalesOrders(companyId, projectId);
  const boardSoIds = [
    ...inboundAccepted.map((r) => r.salesOrder?.id).filter((id): id is string => Boolean(id)),
    ...checkoutOrders.map((o) => o.id),
  ];
  const openLines = await listOpenShipmentsForBoard(companyId, projectId, boardSoIds);

  const openByLineId = new Map(openLines.map((l) => [l.salesOrderLineId, l]));

  const needsReviewRaw = incomingLoad.rows;
  const needsReview = needsReviewRaw.map((row) => {
    const preview = mailroomIncomingPreviewFromExtract(row.extractJson);
    return {
      id: row.id,
      channel: row.channel,
      subject: row.subject,
      status: row.status,
      receivedAt: row.receivedAt.toISOString(),
      fromPhone: row.fromPhone,
      fromAddress: row.fromAddress,
      customerName: preview.customerName,
      externalPoNumber: preview.externalPoNumber,
      lineCount: preview.lineCount,
      itemPreview: preview.itemPreview,
    };
  });

  const activeHolds = await prisma.salesOrderLinePartialHold.findMany({
    where: { companyId, active: true },
  });
  const holdByLineId = new Map(
    activeHolds.map((h) => [h.salesOrderLineId, partialHoldToView(h, today)] as const),
  );

  const inboundRows = inboundAccepted as InboundWithSo[];
  const inboundBySoId = new Map(
    inboundRows.filter((r) => r.salesOrder).map((r) => [r.salesOrder!.id, r] as const),
  );

  const built = buildAllMailroomBoardColumns(
    inboundRows,
    checkoutOrders,
    openByLineId,
    today,
    defaultDays,
    holdByLineId,
  );
  let openPos = built.openPos;
  let yetToDispatch = built.yetToDispatch;
  let partialDispatched = built.partialDispatched;
  let dispatched = built.dispatched;

  const filterCustomers = collectMailroomCustomerNames(
    needsReview,
    openPos,
    yetToDispatch,
    partialDispatched,
    dispatched,
  );

  openPos = filterCards(openPos, inboundBySoId, cardFilters);
  yetToDispatch = filterCards(yetToDispatch, inboundBySoId, cardFilters);
  partialDispatched = filterCards(partialDispatched, inboundBySoId, cardFilters);
  dispatched = filterCards(dispatched, inboundBySoId, cardFilters);

  let openLineCount = 0;
  let packagingLineCount = 0;
  let dispatchedLineCount = 0;
  let partialLineCount = 0;
  let overduePartialItems = 0;
  let overdueLineCount = 0;
  let dueSoonCount = 0;

  for (const col of [...openPos, ...yetToDispatch, ...partialDispatched]) {
    for (const ln of col.lines) {
      if (ln.mailroomLane === 'OPEN') openLineCount += 1;
      if (ln.mailroomLane === 'PACKAGING') packagingLineCount += 1;
      if (ln.mailroomLane === 'PARTIAL_DISPATCHED') partialLineCount += 1;
      if (ln.partialHold?.delayed) overduePartialItems += 1;
      if (ln.sla === 'overdue') overdueLineCount += 1;
      if (ln.sla === 'due_soon') dueSoonCount += 1;
    }
  }
  for (const col of dispatched) {
    dispatchedLineCount += col.lines.length;
  }

  const totalActivePoCount =
    needsReview.length + openPos.length + yetToDispatch.length + partialDispatched.length + dispatched.length;

  return {
    summary: {
      totalActivePoCount,
      incomingPoCount: needsReview.length,
      poCount: needsReview.length,
      openPoCount: openPos.length,
      toBeDispatchedCount: openPos.length,
      packagingPoCount: yetToDispatch.length,
      packingCount: yetToDispatch.length,
      partialDispatchedCount: partialDispatched.length,
      dispatchedPoCount: dispatched.length,
      openLineCount,
      packagingLineCount,
      dispatchedLineCount,
      partialLineCount,
      overduePartialItems,
      overdueLineCount,
      dueSoonCount,
    },
    needsReview,
    openPos,
    yetToDispatch,
    partialDispatched,
    dispatched,
    filterOptions: { customers: filterCustomers },
    meta: {
      acceptedInboundTotal,
      incomingTotal,
      acceptedInboundLoaded: inboundAccepted.length,
      incomingLoaded: needsReviewRaw.length,
      truncated: acceptedLoad.truncated || incomingLoad.truncated,
      pageInfo: {
        accepted: {
          hasMore: acceptedLoad.hasMore,
          nextCursor: acceptedLoad.nextCursor,
        },
        incoming: {
          hasMore: incomingLoad.hasMore,
          nextCursor: incomingLoad.nextCursor,
        },
      },
    },
  };
}


function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

const MAILROOM_EXPORT_HEADERS = [
  'Section',
  'PO Number',
  'Sales Order',
  'Customer',
  'Received At',
  'Item',
  'Ordered Qty',
  'Dispatched Qty',
  'Outstanding Qty',
  'Unit',
  'PO Unit Price',
  'Ship By',
  'Partial Reason',
  'Partial Note',
] as const;

type MailroomBoardExportSheet = { sheetName: string; rows: unknown[][] };

function filterMailroomIncomingExportRows(
  needsReview: Awaited<ReturnType<typeof getMailroomBoard>>['needsReview'],
  filters?: MailroomBoardQueryInput,
) {
  return needsReview.filter((row) => {
    if (filters?.channel && filters.channel !== 'ALL' && row.channel !== filters.channel) return false;
    const receivedDate = row.receivedAt.slice(0, 10);
    if (filters?.receivedFrom && receivedDate < filters.receivedFrom) return false;
    if (filters?.receivedTo && receivedDate > filters.receivedTo) return false;
    if (filters?.customers?.length) {
      const customer = (row.customerName ?? '').toLocaleLowerCase();
      if (!filters.customers.some((name) => name.toLocaleLowerCase() === customer)) return false;
    }
    const q = filters?.q?.trim().toLocaleLowerCase();
    if (q) {
      const haystack = [
        row.customerName,
        row.externalPoNumber,
        row.subject,
        ...(row.itemPreview ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function mailroomCardLineExportRows(section: string, cards: BoardCard[]): unknown[][] {
  const out: unknown[][] = [];
  for (const card of cards) {
    for (const line of card.lines) {
      out.push([
        section,
        card.externalPoNumber ?? '',
        card.soNumber,
        card.customerName,
        card.receivedAt,
        line.itemName,
        line.orderedQty,
        line.deliveredQty,
        line.remainingQty,
        line.unit,
        line.rate,
        line.shipBy,
        line.partialHold?.reasonCategory ?? '',
        line.partialHold?.explanation ?? '',
      ]);
    }
  }
  return out;
}

/** Build export rows for one or all mailroom lanes (server filters; optional single-stage scope). */
export function buildMailroomBoardExportSheets(
  board: Awaited<ReturnType<typeof getMailroomBoard>>,
  filters?: MailroomBoardQueryInput,
  opts?: { allStages?: boolean },
): MailroomBoardExportSheet[] {
  const stage = opts?.allStages ? undefined : filters?.stage;
  const sheets: MailroomBoardExportSheet[] = [];

  const pushLane = (sheetName: string, sectionLabel: string, stageKey: string, cards: BoardCard[]) => {
    if (stage && stage !== stageKey) return;
    sheets.push({ sheetName, rows: mailroomCardLineExportRows(sectionLabel, cards) });
  };

  pushLane('To be dispatched', 'To be Dispatched', 'to_be_dispatched', board.openPos);
  pushLane('Packing', 'Packing', 'packing', board.yetToDispatch);
  pushLane('Outstanding items', 'Outstanding items', 'partial_dispatched', board.partialDispatched);
  pushLane('Dispatched', 'Dispatched', 'dispatched', board.dispatched);

  if (!stage || stage === 'po') {
    const incoming = filterMailroomIncomingExportRows(board.needsReview, filters);
    const rows: unknown[][] = incoming.map((row) => [
      'PO',
      row.externalPoNumber ?? '',
      '',
      row.customerName ?? '',
      row.receivedAt,
      (row.itemPreview ?? []).join('; '),
      row.lineCount ?? '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);
    sheets.unshift({ sheetName: 'PO inbox', rows });
  }

  return sheets;
}

/** Export the same filtered board data shown in the UI, optionally scoped to one stage. */
export async function exportMailroomBoardCsv(
  companyId: string,
  userId: string,
  role: string,
  query?: MailroomBoardQueryInput,
): Promise<string> {
  const board = await getMailroomBoard(companyId, userId, role, query);
  const rows: unknown[][] = [[...MAILROOM_EXPORT_HEADERS]];
  for (const sheet of buildMailroomBoardExportSheets(board, query)) {
    rows.push(...sheet.rows);
  }
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

/** Multi-sheet workbook — one tab per mailroom lane (current server filters, all stages). */
export async function exportMailroomBoardXlsx(
  companyId: string,
  userId: string,
  role: string,
  query?: MailroomBoardQueryInput,
): Promise<Buffer> {
  const board = await getMailroomBoard(companyId, userId, role, query);
  const sheets = buildMailroomBoardExportSheets(board, query, { allStages: true });
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BuildFlow';
  for (const { sheetName, rows } of sheets) {
    const ws = wb.addWorksheet(sheetName.slice(0, 31));
    ws.addRow([...MAILROOM_EXPORT_HEADERS]);
    ws.getRow(1).font = { bold: true };
    for (const row of rows) ws.addRow(row);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export type PatchMailroomLaneResult = {
  updated: number;
  lane: MailroomLane;
  salesOrderLineIds: string[];
  salesOrderIds: string[];
};

function patchMailroomLaneResult(
  lane: MailroomLane,
  salesOrderLineIds: string[],
  salesOrderIds: Iterable<string>,
): PatchMailroomLaneResult {
  return {
    updated: salesOrderLineIds.length,
    lane,
    salesOrderLineIds,
    salesOrderIds: [...new Set(salesOrderIds)],
  };
}

export async function patchMailroomLane(
  companyId: string,
  userId: string,
  role: string,
  input: PatchMailroomLaneInput,
): Promise<PatchMailroomLaneResult> {
  await resolveProject(companyId, userId, role);
  if (input.lane === 'DISPATCHED') {
    throw ApiError.badRequest('Use dispatch proof to move lines to Dispatched');
  }

  const ids = [...new Set(input.salesOrderLineIds)];
  if (ids.length !== input.salesOrderLineIds.length) {
    throw ApiError.badRequest('A sales order line can only be moved once');
  }
  const lines = await prisma.salesOrderLine.findMany({
    where: { id: { in: ids }, salesOrder: { companyId } },
    select: {
      id: true,
      mailroomLane: true,
      quantity: true,
      deliveredQty: true,
      resourceId: true,
      itemName: true,
      rate: true,
      salesOrderId: true,
      salesOrder: { select: { customerId: true } },
    },
  });
  if (lines.length !== ids.length) {
    throw ApiError.badRequest('One or more lines were not found');
  }

  const fromLane = lines[0]!.mailroomLane;
  if (lines.some((line) => line.mailroomLane !== fromLane)) {
    throw ApiError.badRequest('Selected lines must share the same stage');
  }
  for (const line of lines) assertMailroomLaneTransition(line.mailroomLane, input.lane);

  const affectedSalesOrderIds = [...new Set(lines.map((line) => line.salesOrderId))];

  // OPEN is the "To Be Dispatched" stage. Before moving into Packing,
  // compare every PO line's captured rate with the company's current master
  // catalogue price (customer price list takes precedence when configured).
  if (fromLane === 'OPEN' && input.lane === 'PACKAGING') {
    const resourceIds = [...new Set(lines.map((line) => line.resourceId))];
    const customerIds = [...new Set(lines.map((line) => line.salesOrder.customerId).filter((id): id is string => Boolean(id)))];
    const [resources, customerPrices] = await Promise.all([
      prisma.resource.findMany({
        where: { id: { in: resourceIds }, companyId, isDeleted: false },
        select: { id: true, name: true, rate: true },
      }),
      customerIds.length
        ? prisma.customerPrice.findMany({
            where: { companyId, customerId: { in: customerIds }, resourceId: { in: resourceIds } },
            select: { customerId: true, resourceId: true, rate: true },
          })
        : Promise.resolve([]),
    ]);
    const resourceById = new Map(resources.map((resource) => [resource.id, resource]));
    const priceByCustomerAndResource = new Map(
      customerPrices.map((price) => [`${price.customerId}:${price.resourceId}`, Number(price.rate)]),
    );
    const mismatches: string[] = [];
    for (const line of lines) {
      const resource = resourceById.get(line.resourceId);
      if (!resource) {
        mismatches.push(`${line.itemName}: linked catalogue item is unavailable`);
        continue;
      }
      const customerId = line.salesOrder.customerId;
      const masterRate = customerId
        ? priceByCustomerAndResource.get(`${customerId}:${line.resourceId}`) ?? Number(resource.rate)
        : Number(resource.rate);
      if (!Number.isFinite(masterRate) || masterRate <= 0) {
        mismatches.push(`${line.itemName}: set a valid master catalogue price first`);
        continue;
      }
      const poRate = Number(line.rate);
      if (!isMailroomPoPriceAligned(poRate, masterRate)) {
        mismatches.push(`${line.itemName}: PO ₹${poRate.toFixed(2)} vs catalogue ₹${masterRate.toFixed(2)}`);
      }
    }
    if (mismatches.length) {
      throw ApiError.conflict(
        `PO price validation failed. Update the master price or review the PO price before Packing: ${mismatches.slice(0, 5).join('; ')}`,
      );
    }
  }

  // Validate the return-to-Packing operation before clearing any hold. A failed
  // validation must leave the line in Partial Dispatched with its active reason.
  if (input.lane === 'PACKAGING' && fromLane === 'PARTIAL_DISPATCHED') {
    const poLines = await prisma.salesOrderLine.findMany({
      where: {
        salesOrderId: { in: affectedSalesOrderIds },
        mailroomLane: 'PARTIAL_DISPATCHED',
        salesOrder: { companyId },
      },
      select: { id: true, quantity: true, deliveredQty: true },
    });
    const expandedIds = poLines.map((line) => line.id);
    const openLines = await listOpenShipments(companyId, userId, role);
    const openById = new Map(openLines.map((line) => [line.salesOrderLineId, line]));
    const hasOutstanding = poLines.some((line) => {
      const remaining =
        openById.get(line.id)?.remainingQty ??
        Number(line.quantity) - Number(line.deliveredQty);
      return remaining > 0.0001;
    });
    if (!hasOutstanding) {
      throw ApiError.badRequest('Nothing outstanding — dispatch remaining qty instead');
    }
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const updated = await tx.salesOrderLine.updateMany({
        where: { id: { in: expandedIds }, salesOrder: { companyId }, mailroomLane: 'PARTIAL_DISPATCHED' },
        data: { mailroomLane: 'PACKAGING' },
      });
      if (updated.count !== expandedIds.length) {
        throw ApiError.conflict('One or more lines changed while returning to Packing. Refresh and retry.');
      }
      await tx.salesOrderLinePartialHold.updateMany({
        where: { companyId, salesOrderLineId: { in: expandedIds }, active: true },
        data: { active: false, clearedAt: now },
      });
    });
    return patchMailroomLaneResult(input.lane, expandedIds, affectedSalesOrderIds);
  }

  if (input.lane === 'PARTIAL_DISPATCHED') {
    const poLines = await prisma.salesOrderLine.findMany({
      where: {
        salesOrderId: { in: affectedSalesOrderIds },
        mailroomLane: fromLane,
        salesOrder: { companyId },
      },
      select: { id: true, quantity: true, deliveredQty: true },
    });
    const expandedIds = poLines.map((line) => line.id);
    const openLines = await listOpenShipments(companyId, userId, role);
    const openById = new Map(openLines.map((line) => [line.salesOrderLineId, line]));
    const idsNeedingReason = poLines
      .filter((line) => {
        const remaining =
          openById.get(line.id)?.remainingQty ??
          Number(line.quantity) - Number(line.deliveredQty);
        return remaining > 0.0001;
      })
      .map((line) => line.id);
    const reasons = input.partialReason
      ? idsNeedingReason.map((salesOrderLineId) => ({ salesOrderLineId, ...input.partialReason! }))
      : input.partialReasons ?? [];
    const reasonIds = reasons.map((reason) => reason.salesOrderLineId);
    if (
      reasonIds.length !== idsNeedingReason.length ||
      new Set(reasonIds).size !== reasonIds.length ||
      idsNeedingReason.some((id) => !reasonIds.includes(id))
    ) {
      throw ApiError.badRequest('Provide one dispatch-level reason and note for the outstanding lines');
    }
    await prisma.$transaction(async (tx) => {
      const updated = await tx.salesOrderLine.updateMany({
        where: { id: { in: expandedIds }, salesOrder: { companyId }, mailroomLane: fromLane },
        data: { mailroomLane: input.lane },
      });
      if (updated.count !== expandedIds.length) {
        throw ApiError.conflict('One or more PO lines changed. Refresh and retry.');
      }
      if (reasons.length > 0) {
        await applyPartialHoldsForLines(companyId, userId, reasons, tx);
      }
    });
    return patchMailroomLaneResult(input.lane, expandedIds, affectedSalesOrderIds);
  }

  const updated = await prisma.salesOrderLine.updateMany({
    where: { id: { in: ids }, salesOrder: { companyId }, mailroomLane: fromLane },
    data: { mailroomLane: input.lane },
  });
  if (updated.count !== ids.length) {
    throw ApiError.conflict('One or more PO lines changed. Refresh and retry.');
  }
  return patchMailroomLaneResult(
    input.lane,
    ids,
    lines.map((line) => line.salesOrderId),
  );
}

export async function patchMailroomPartialReason(
  companyId: string,
  userId: string,
  role: string,
  input: PatchMailroomPartialReasonInput,
) {
  await resolveProject(companyId, userId, role);
  return patchPartialReasonForLine(companyId, userId, input);
}

export async function patchMailroomShipBy(
  companyId: string,
  userId: string,
  role: string,
  input: PatchMailroomShipByInput,
) {
  await resolveProject(companyId, userId, role);
  const shipDate = parseDateOnlyToDate(input.shipBy);

  if (input.salesOrderLineId) {
    const line = await prisma.salesOrderLine.findFirst({
      where: { id: input.salesOrderLineId, salesOrder: { companyId } },
    });
    if (!line) throw ApiError.notFound('Sales order line not found');
    await prisma.salesOrderLine.update({
      where: { id: line.id },
      data: { promisedShipBy: shipDate },
    });
    return { salesOrderLineId: line.id, shipBy: input.shipBy };
  }

  const so = await prisma.salesOrder.findFirst({
    where: { id: input.salesOrderId!, companyId },
  });
  if (!so) throw ApiError.notFound('Sales order not found');
  await prisma.salesOrder.update({
    where: { id: so.id },
    data: { expectedDelivery: shipDate },
  });
  return { salesOrderId: so.id, shipBy: input.shipBy };
}

type InvoiceExtractLine = { description: string; quantity: number; unit?: string | null };

const DISPATCH_INVOICE_LLM_PROMPT =
  'Extract line items from this tax invoice or dispatch proof (items leaving the warehouse). ' +
  'Use the same care as for customer PO documents. Return STRICT JSON only: ' +
  '{"lines":[{"description":string,"quantity":number,"unit":string|null}]}. Quantities must be > 0.';

const INVOICE_SKU_RE = /\b(M\d{9,10})\b/;
const INVOICE_QTY_UNIT_RE =
  /(\d+(?:\.\d+)?)\s+(nos|kg|rmt|sheets?|bags?|boxes?|pairs?|packs?)\b/i;

/** Prefer table text from BuildFlow QA tax invoices (Qty column beats LLM PO qty). */
export function parseDispatchInvoiceLinesFromText(text: string): InvoiceExtractLine[] {
  const lines = text
    .split(/\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const bySku = new Map<string, InvoiceExtractLine>();

  for (let i = 0; i < lines.length; i++) {
    const sku = lines[i]!.match(INVOICE_SKU_RE)?.[1];
    if (!sku || bySku.has(sku)) continue;

    for (let j = i; j < Math.min(i + 10, lines.length); j++) {
      const qtyUnit = lines[j]!.match(INVOICE_QTY_UNIT_RE);
      if (!qtyUnit) continue;
      const quantity = Number(qtyUnit[1]);
      if (!(quantity > 0)) continue;
      const description = lines
        .slice(i, j + 1)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240);
      bySku.set(sku, {
        description,
        quantity,
        unit: qtyUnit[2]!.toLowerCase(),
      });
      break;
    }
  }
  return [...bySku.values()];
}

function skuFromInvoiceExtractLine(line: InvoiceExtractLine): string | null {
  return line.description.match(INVOICE_SKU_RE)?.[1] ?? null;
}

export function mergeInvoiceExtractLines(
  llmLines: InvoiceExtractLine[],
  textLines: InvoiceExtractLine[],
): InvoiceExtractLine[] {
  const textBySku = new Map<string, InvoiceExtractLine>();
  for (const t of textLines) {
    const sku = skuFromInvoiceExtractLine(t);
    if (sku) textBySku.set(sku, t);
  }
  const usedText = new Set<string>();
  const merged: InvoiceExtractLine[] = [];
  for (const l of llmLines) {
    const sku = skuFromInvoiceExtractLine(l);
    let fromText = sku ? textBySku.get(sku) : undefined;
    if (!fromText && textBySku.size === 1 && llmLines.length === 1) {
      fromText = [...textBySku.values()][0];
    }
    if (fromText) {
      const textSku = skuFromInvoiceExtractLine(fromText);
      merged.push({
        ...l,
        quantity: fromText.quantity,
        unit: fromText.unit ?? l.unit,
        description: fromText.description || l.description,
      });
      if (textSku) usedText.add(textSku);
    } else {
      merged.push(l);
    }
  }
  for (const [sku, t] of textBySku) {
    if (!usedText.has(sku)) merged.push(t);
  }
  if (merged.length > 0) return merged;
  return textLines.length > 0 ? textLines : llmLines;
}

type PackagingOpenLine = Awaited<ReturnType<typeof listOpenShipments>>[number];

export type DispatchInvoiceMatchRow = {
  salesOrderLineId: string;
  itemName: string;
  suggestedQty: number;
  maxQty: number;
  confidence: number;
  invoiceDescription: string;
  invoiceMatched: boolean;
};

async function extractExternalInvoiceLines(
  companyId: string,
  fileContent: string,
  filename: string,
  contentType: string,
): Promise<{
  lines: InvoiceExtractLine[];
  method: 'text' | 'vision' | 'vision+text' | 'none';
  warning?: string;
}> {
  const prep = await prepareInboundUploadForLlm(fileContent, filename, contentType);
  if (prep.visionImages.length === 0 && !prep.text.trim()) {
    return {
      lines: [],
      method: 'none',
      warning: 'Could not read text or images from this file — select lines manually to dispatch.',
    };
  }

  const textLines = parseDispatchInvoiceLinesFromText(prep.text);

  const { raw, method } = await runInboundDocumentLlm(companyId, DISPATCH_INVOICE_LLM_PROMPT, prep);
  let llmLines: InvoiceExtractLine[] = [];
  if (raw) {
    try {
      const parsed = parseLlmJsonPayload(raw) as { lines?: InvoiceExtractLine[] };
      llmLines = (parsed.lines ?? []).filter((l) => l.description?.trim() && l.quantity > 0);
    } catch {
      /* fall back to text parse */
    }
  }

  const lines = mergeInvoiceExtractLines(llmLines, textLines);
  if (lines.length === 0) {
    if (!raw && textLines.length === 0) {
      return {
        lines: [],
        method: 'none',
        warning:
          'AI is not configured (Settings → Integrations). Proof is saved — tick lines manually to dispatch.',
      };
    }
    return {
      lines: [],
      method: textLines.length > 0 ? 'text' : method,
      warning: 'No line items found on the invoice — select PO lines manually to dispatch.',
    };
  }
  const outMethod =
    textLines.length > 0 && llmLines.length > 0 ? method : textLines.length > 0 ? 'text' : method;
  return { lines, method: outMethod };
}

/** Match invoice extract to Yet-to-dispatch lines; unmatched PO lines stay available for manual opt-in. */
export function buildDispatchInvoiceMatchRows(
  openForOrder: PackagingOpenLine[],
  extracted: InvoiceExtractLine[],
): DispatchInvoiceMatchRow[] {
  const matchedByLineId = new Map<string, DispatchInvoiceMatchRow>();

  for (const inv of extracted) {
    const invSku = skuFromInvoiceExtractLine(inv);
    let best: PackagingOpenLine | null = null;
    let bestScore = 0;
    if (invSku) {
      best = openForOrder.find((line) => line.itemName.includes(invSku)) ?? null;
      if (best) bestScore = 0.95;
    }
    for (const line of openForOrder) {
      const score = invoiceLineMatchScore(inv.description, line.itemName);
      if (score > bestScore) {
        bestScore = score;
        best = line;
      }
    }
    if (!best || bestScore < 0.4) continue;
    const qty = Math.min(Number(inv.quantity), best.remainingQty);
    if (qty <= 0) continue;
    const prev = matchedByLineId.get(best.salesOrderLineId);
    if (prev && prev.confidence >= bestScore) continue;
    matchedByLineId.set(best.salesOrderLineId, {
      salesOrderLineId: best.salesOrderLineId,
      itemName: best.itemName,
      suggestedQty: qty,
      maxQty: best.remainingQty,
      confidence: bestScore,
      invoiceDescription: inv.description,
      invoiceMatched: true,
    });
  }

  const rows: DispatchInvoiceMatchRow[] = [];
  for (const line of openForOrder) {
    const hit = matchedByLineId.get(line.salesOrderLineId);
    if (hit) {
      rows.push(hit);
      continue;
    }
    rows.push({
      salesOrderLineId: line.salesOrderLineId,
      itemName: line.itemName,
      suggestedQty: line.remainingQty,
      maxQty: line.remainingQty,
      confidence: 0,
      invoiceDescription: 'Not on this invoice — stays in Yet to dispatch unless you select it',
      invoiceMatched: false,
    });
  }
  return rows;
}

function normalizeDesc(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function invoiceLineMatchScore(invoiceDescription: string, itemName: string): number {
  const invNorm = normalizeDesc(invoiceDescription);
  const nameNorm = normalizeDesc(itemName);
  if (nameNorm === invNorm) return 1;
  if (nameNorm.includes(invNorm) || invNorm.includes(nameNorm)) return 0.75;
  const skuInParens = invNorm.match(/\(([a-z0-9][a-z0-9_-]{1,})\)/);
  if (skuInParens && nameNorm.includes(skuInParens[1]!.toLowerCase())) return 0.82;
  const invWords = invNorm.split(' ').filter((w) => w.length > 2);
  const hits = invWords.filter((w) => nameNorm.includes(w)).length;
  if (hits >= 2) return 0.55;
  if (invWords.some((w) => w.length > 3 && nameNorm.includes(w))) return 0.45;
  return 0;
}

export async function uploadExternalInvoice(
  companyId: string,
  userId: string,
  role: string,
  input: ExternalInvoiceUploadInput,
) {
  await resolveProject(companyId, userId, role);
  const so = await prisma.salesOrder.findFirst({
    where: { id: input.salesOrderId, companyId },
    include: { lines: true },
  });
  if (!so) throw ApiError.notFound('Sales order not found');

  const openLines = await listOpenShipments(companyId, userId, role);
  // Dispatch proof may cover both first-time Packing lines and outstanding
  // quantities from a previous partial dispatch.
  const dispatchableLineIds = new Set(
    so.lines
      .filter((line) => line.mailroomLane === 'PACKAGING' || line.mailroomLane === 'PARTIAL_DISPATCHED')
      .map((line) => line.id),
  );
  const openForOrder = openLines.filter(
    (line) => line.salesOrderId === so.id && dispatchableLineIds.has(line.salesOrderLineId),
  );
  if (openForOrder.length === 0) {
    throw ApiError.badRequest('Move outstanding PO lines to Packing or Partial Dispatched before uploading dispatch proof');
  }

  const extractResult = await extractExternalInvoiceLines(
    companyId,
    input.fileContent,
    input.filename,
    input.contentType,
  );
  const { lines: extracted, method: extractionMethod, warning: extractWarning } = extractResult;

  const matches = buildDispatchInvoiceMatchRows(openForOrder, extracted);

  const doc = await prisma.externalDispatchDocument.create({
    data: {
      id: randomUUID(),
      companyId,
      inboundOrderMessageId: input.inboundOrderMessageId ?? null,
      salesOrderId: so.id,
      filename: input.filename,
      contentType: input.contentType,
      status: 'REVIEW',
      extractJson: {
        lines: extracted,
        extractionMethod,
        extractWarning,
      } as Prisma.InputJsonValue,
      matchJson: { matches } as Prisma.InputJsonValue,
      createdBy: userId,
    },
  });

  return {
    documentId: doc.id,
    matches,
    extractedLines: extracted,
    extractionMethod,
    extractWarning,
  };
}

/** Mailroom auto-drafts use `PO {soNumber} · {vehicle}` — drop stranded DRAFTs before retrying dispatch. */
async function cancelStaleMailroomDraftRuns(companyId: string, soNumber: string) {
  const ridePrefix = `PO ${soNumber} ·`;
  const stale = await prisma.deliveryRun.findMany({
    where: { companyId, status: 'DRAFT', rideName: { startsWith: ridePrefix } },
    select: { id: true },
  });
  if (stale.length === 0) return;
  await prisma.deliveryRun.updateMany({
    where: { id: { in: stale.map((r) => r.id) }, companyId, status: 'DRAFT' },
    data: { status: 'CANCELLED', updatedAt: new Date() },
  });
}

async function applyMailroomPostDispatch(
  companyId: string,
  userId: string,
  salesOrderId: string,
  dispatchedAt: Date,
  reasons: Parameters<typeof applyPartialHoldsForLines>[2],
): Promise<void> {
  const { anyOutstanding } = await syncMailroomLanesAfterDispatch(
    prisma,
    companyId,
    salesOrderId,
    dispatchedAt,
  );
  if (anyOutstanding) {
    await applyPartialHoldsForLines(companyId, userId, reasons);
  }
}

async function runVehicleDispatch(
  companyId: string,
  userId: string,
  role: string,
  opts: {
    soNumber: string;
    fleetVehicleId: string;
    driverName?: string | null;
    transportMode?: 'OWN' | 'THIRD_PARTY';
    transporterName?: string | null;
    lines: Array<{ salesOrderLineId: string; quantity: number }>;
    onDispatchTransaction?: (tx: Prisma.TransactionClient, runId: string) => Promise<void>;
    afterDispatchCommitted?: (ctx: { runId: string }) => Promise<void>;
  },
) {
  const fleet = await assertFleetVehicleForCompany(companyId, opts.fleetVehicleId);
  const label = fleet.displayName?.trim() || fleet.registrationNumber;
  const transportMode = opts.transportMode ?? (fleet.ownership === 'HIRED_STANDING' ? 'THIRD_PARTY' : 'OWN');
  const runDate = new Date();

  await cancelStaleMailroomDraftRuns(companyId, opts.soNumber);

  const draft = await createDeliveryRun(companyId, userId, role, {
    rideName: `PO ${opts.soNumber} · ${label}`.slice(0, 120),
    runDate,
    vehicles: [
      {
        code: VEHICLE_CODE,
        label,
        fleetVehicleId: fleet.id,
        driverName: opts.driverName ?? fleet.defaultDriverName ?? null,
        transportMode,
        transporterName: opts.transporterName ?? fleet.transporterName ?? null,
        plannedDepartAt: runDate,
      },
    ],
    lines: opts.lines.map((l) => ({
      salesOrderLineId: l.salesOrderLineId,
      quantity: l.quantity,
      vehicleCode: VEHICLE_CODE,
    })),
  });

  try {
    return await dispatchDeliveryRun(companyId, userId, role, draft.id, {
      onDispatchTransaction: opts.onDispatchTransaction,
      onDispatchAfterCommit: opts.afterDispatchCommitted,
    });
  } catch (error) {
    // The draft is only a reservation. Remove it when the atomic dispatch
    // transaction fails so it cannot strand quantities in the open-run list.
    try {
      await cancelDeliveryRun(companyId, userId, role, draft.id);
    } catch {
      // Preserve the original dispatch error; cleanup is best-effort.
    }
    throw error;
  }
}

export async function confirmMailroomDispatch(
  companyId: string,
  userId: string,
  role: string,
  documentId: string,
  input: ConfirmMailroomDispatchInput,
) {
  const doc = await prisma.externalDispatchDocument.findFirst({
    where: { id: documentId, companyId },
    include: { salesOrder: { select: { soNumber: true } } },
  });
  if (!doc) throw ApiError.notFound('Dispatch document not found');
  if (doc.status === 'APPLIED') {
    return {
      idempotent: true as const,
      documentId: doc.id,
      salesOrderId: doc.salesOrderId,
      deliveryRunId: doc.deliveryRunId,
    };
  }
  if (doc.status === 'REJECTED') throw ApiError.badRequest('Dispatch document was rejected — upload again');

  const selected = input.matches.filter((m) => m.selected !== false);
  if (selected.length === 0) throw ApiError.badRequest('Select at least one line');

  const lineIds = selected.map((m) => m.salesOrderLineId);
  if (new Set(lineIds).size !== lineIds.length) {
    throw ApiError.badRequest('A sales order line can only be selected once per dispatch');
  }
  if (selected.some((m) => !Number.isFinite(m.quantity) || m.quantity <= 0)) {
    throw ApiError.badRequest('Every dispatched quantity must be a positive number');
  }

  const lines = await prisma.salesOrderLine.findMany({
    where: { id: { in: lineIds }, salesOrderId: doc.salesOrderId },
    select: { id: true, mailroomLane: true, quantity: true, deliveredQty: true },
  });
  if (lines.length !== lineIds.length) throw ApiError.badRequest('Invalid line selection');
  if (lines.some((l) => l.mailroomLane !== 'PACKAGING' && l.mailroomLane !== 'PARTIAL_DISPATCHED')) {
    throw ApiError.badRequest('Only lines in Packing or Partial Dispatched can be confirmed');
  }

  // Preflight all quantities and partial-dispatch requirements before creating or
  // dispatching a delivery run (which posts stock-out and challan records).
  const selectedById = new Map(selected.map((m) => [m.salesOrderLineId, m.quantity]));
  const allSoLines = await prisma.salesOrderLine.findMany({
    where: { salesOrderId: doc.salesOrderId, salesOrder: { companyId } },
    select: { id: true, quantity: true, deliveredQty: true },
  });
  const partialLineIds = projectedOutstandingLineIds(
    allSoLines.map((line) => ({
      id: line.id,
      quantity: Number(line.quantity),
      deliveredQty: Number(line.deliveredQty),
    })),
    selectedById,
  );
  // A single dispatch-operation reason is the canonical input. Expand it to
  // every line that will still be outstanding on the PO (including unselected lines).
  const reasons = input.partialReason
    ? partialLineIds.map((salesOrderLineId) => ({
        salesOrderLineId,
        ...input.partialReason!,
      }))
    : input.partialReasons ?? [];
  const reasonIds = reasons.map((reason) => reason.salesOrderLineId);
  if (new Set(reasonIds).size !== reasonIds.length) {
    throw ApiError.badRequest('A partial-dispatch reason can only be supplied once per line');
  }
  if (partialLineIds.some((id) => !reasonIds.includes(id))) {
    throw ApiError.badRequest('Outstanding items require one dispatch-level reason and note');
  }
  if (reasons.some((reason) => !partialLineIds.includes(reason.salesOrderLineId))) {
    throw ApiError.badRequest('Partial-dispatch reasons must match lines with outstanding quantities');
  }

  const dispatchedAt = new Date();

  return runVehicleDispatch(companyId, userId, role, {
    soNumber: doc.salesOrder.soNumber,
    fleetVehicleId: input.fleetVehicleId,
    driverName: input.driverName,
    transportMode: input.transportMode,
    transporterName: input.transporterName,
    lines: selected.map((m) => ({
      salesOrderLineId: m.salesOrderLineId,
      quantity: m.quantity,
    })),
    onDispatchTransaction: async (tx, runId) => {
      const applied = await tx.externalDispatchDocument.updateMany({
        where: { id: doc.id, companyId, status: 'REVIEW' },
        data: {
          status: 'APPLIED',
          fleetVehicleId: input.fleetVehicleId,
          deliveryRunId: runId,
          dispatchedAt,
          matchJson: {
            ...(doc.matchJson as object),
            applied: input.matches,
          } as Prisma.InputJsonValue,
        },
      });
      if (applied.count !== 1) {
        throw ApiError.conflict('Dispatch document was already processed. Refresh the mailroom.');
      }
    },
    afterDispatchCommitted: async () => {
      await applyMailroomPostDispatch(
        companyId,
        userId,
        doc.salesOrderId,
        dispatchedAt,
        reasons,
      );
    },
  });
}

export async function getMailroomPoDetail(
  companyId: string,
  userId: string,
  role: string,
  salesOrderId: string,
) {
  await resolveProject(companyId, userId, role);
  const inbound = await prisma.inboundOrderMessage.findFirst({
    where: { companyId, salesOrderId, status: 'ACCEPTED' },
    include: {
      salesOrder: { include: { lines: true } },
    },
  });

  let salesOrder = inbound?.salesOrder ?? null;
  let channel: string = inbound?.channel ?? 'MANUAL';
  let inboundId = inbound?.id ?? '';
  let receivedAt: Date | null = inbound?.receivedAt ?? null;

  if (!salesOrder) {
    salesOrder = await prisma.salesOrder.findFirst({
      where: { id: salesOrderId, companyId },
      include: { lines: true },
    });
    if (!salesOrder || !salesOrderVisibleOnMailroomBoard(salesOrder)) {
      throw ApiError.notFound('PO not found on mailroom board');
    }
    if (salesOrder.notes?.includes(CHECKOUT_MAILROOM_NOTES_MARKER)) {
      channel = 'CHECKOUT';
    } else {
      const linked = await prisma.inboundOrderMessage.findFirst({
        where: { companyId, salesOrderId },
        orderBy: { receivedAt: 'desc' },
        select: { id: true, channel: true, receivedAt: true },
      });
      if (linked) {
        inboundId = linked.id;
        channel = linked.channel;
        receivedAt = linked.receivedAt;
      }
    }
    receivedAt = receivedAt ?? salesOrder.orderDate ?? salesOrder.createdAt;
  }

  const openLines = await listOpenShipments(companyId, userId, role);
  const openByLineId = new Map(openLines.map((l) => [l.salesOrderLineId, l]));
  const holds = await prisma.salesOrderLinePartialHold.findMany({
    where: { companyId, salesOrderLineId: { in: salesOrder.lines.map((l) => l.id) } },
    orderBy: { createdAt: 'desc' },
  });
  const audits = await prisma.mailroomPartialReasonAudit.findMany({
    where: { salesOrderLineId: { in: salesOrder.lines.map((l) => l.id) } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  const auditsByLine = new Map<string, typeof audits>();
  for (const a of audits) {
    const arr = auditsByLine.get(a.salesOrderLineId) ?? [];
    arr.push(a);
    auditsByLine.set(a.salesOrderLineId, arr);
  }
  const activeHoldByLine = new Map(
    holds.filter((h) => h.active).map((h) => [h.salesOrderLineId, h] as const),
  );

  const docs = await prisma.externalDispatchDocument.findMany({
    where: { companyId, salesOrderId, status: 'APPLIED' },
    orderBy: { dispatchedAt: 'desc' },
    select: {
      id: true,
      filename: true,
      dispatchedAt: true,
      deliveryRunId: true,
      matchJson: true,
    },
  });

  const today = todayDateOnly();
  const lines = salesOrder.lines.map((sol) => {
    const open = openByLineId.get(sol.id);
    const orderedQty = Number(sol.quantity);
    const deliveredQtyLine = Number(sol.deliveredQty);
    const reservedQty = open?.reservedQty ?? 0;
    const remainingQty =
      open?.remainingQty ??
      Math.max(0, orderedQty - deliveredQtyLine - reservedQty);
    const hold = activeHoldByLine.get(sol.id);
    return {
      salesOrderLineId: sol.id,
      itemName: sol.itemName,
      unit: sol.unit,
      orderedQty: Number(sol.quantity),
      deliveredQty: Number(sol.deliveredQty),
      remainingQty,
      mailroomLane: sol.mailroomLane,
      partialHold: hold ? partialHoldToView(hold, today) : null,
      reasonAudits: (auditsByLine.get(sol.id) ?? []).map((a) => ({
        previousReason: a.previousReason,
        newReason: a.newReason,
        previousExplanation: a.previousExplanation,
        newExplanation: a.newExplanation,
        updatedAt: a.createdAt.toISOString(),
      })),
    };
  });

  return {
    inboundId,
    salesOrderId,
    soNumber: salesOrder.soNumber,
    customerName: salesOrder.customerName,
    channel,
    receivedAt: (receivedAt ?? salesOrder.createdAt).toISOString(),
    lines,
    dispatchHistory: docs.map((d) => ({
      documentId: d.id,
      filename: d.filename,
      dispatchedAt: d.dispatchedAt?.toISOString() ?? null,
      deliveryRunId: d.deliveryRunId,
    })),
  };
}

export async function rejectMailroomDispatch(
  companyId: string,
  userId: string,
  role: string,
  documentId: string,
) {
  await resolveProject(companyId, userId, role);
  const doc = await prisma.externalDispatchDocument.findFirst({
    where: { id: documentId, companyId },
  });
  if (!doc) throw ApiError.notFound('Dispatch document not found');
  if (doc.status === 'APPLIED') throw ApiError.badRequest('Dispatch already completed');
  if (doc.status === 'REJECTED') return { documentId, status: 'REJECTED' as const };

  const rejected = await prisma.externalDispatchDocument.updateMany({
    where: { id: doc.id, companyId, status: 'REVIEW' },
    data: { status: 'REJECTED' },
  });
  if (rejected.count !== 1) {
    const current = await prisma.externalDispatchDocument.findFirst({
      where: { id: doc.id, companyId },
      select: { status: true },
    });
    if (current?.status === 'APPLIED') throw ApiError.badRequest('Dispatch already completed');
    if (current?.status === 'REJECTED') return { documentId, status: 'REJECTED' as const };
    throw ApiError.conflict('Dispatch proof changed while rejecting. Refresh the mailroom.');
  }
  return { documentId, status: 'REJECTED' as const };
}

/** Enterprise sales: dispatch from Ready to ship without a prior mailroom drag. */
export async function directVehicleDispatch(
  companyId: string,
  userId: string,
  role: string,
  input: ConfirmMailroomDispatchInput & { salesOrderId: string },
) {
  await resolveProject(companyId, userId, role);
  const so = await prisma.salesOrder.findFirst({
    where: { id: input.salesOrderId, companyId },
    select: { soNumber: true },
  });
  if (!so) throw ApiError.notFound('Sales order not found');

  const selected = input.matches.filter((m) => m.selected !== false);
  if (selected.length === 0) throw ApiError.badRequest('Select at least one line');
  if (selected.some((m) => !Number.isFinite(m.quantity) || m.quantity <= 0)) {
    throw ApiError.badRequest('Every dispatched quantity must be a positive number');
  }

  const lineIds = selected.map((m) => m.salesOrderLineId);
  if (new Set(lineIds).size !== lineIds.length) {
    throw ApiError.badRequest('A sales order line can only be selected once per dispatch');
  }
  const lines = await prisma.salesOrderLine.findMany({
    where: { id: { in: lineIds }, salesOrderId: input.salesOrderId },
    select: { id: true, mailroomLane: true, quantity: true, deliveredQty: true },
  });
  if (lines.length !== lineIds.length) throw ApiError.badRequest('Invalid line selection');
  if (lines.some((line) => line.mailroomLane !== 'PACKAGING' && line.mailroomLane !== 'PARTIAL_DISPATCHED')) {
    throw ApiError.badRequest('Only lines in Packing or Partial Dispatched can be dispatched');
  }

  const selectedById = new Map(selected.map((m) => [m.salesOrderLineId, m.quantity]));
  const allSoLines = await prisma.salesOrderLine.findMany({
    where: { salesOrderId: input.salesOrderId, salesOrder: { companyId } },
    select: { id: true, quantity: true, deliveredQty: true },
  });
  const partialLineIds = projectedOutstandingLineIds(
    allSoLines.map((line) => ({
      id: line.id,
      quantity: Number(line.quantity),
      deliveredQty: Number(line.deliveredQty),
    })),
    selectedById,
  );
  const reasons = input.partialReason
    ? partialLineIds.map((salesOrderLineId) => ({ salesOrderLineId, ...input.partialReason! }))
    : input.partialReasons ?? [];
  const reasonIds = reasons.map((reason) => reason.salesOrderLineId);
  if (partialLineIds.some((id) => !reasonIds.includes(id)) ||
      reasons.some((reason) => !partialLineIds.includes(reason.salesOrderLineId))) {
    throw ApiError.badRequest('Provide one dispatch-level reason for all outstanding quantities');
  }

  const dispatchedAt = new Date();
  return runVehicleDispatch(companyId, userId, role, {
    soNumber: so.soNumber,
    fleetVehicleId: input.fleetVehicleId,
    driverName: input.driverName,
    transportMode: input.transportMode,
    transporterName: input.transporterName,
    lines: selected.map((m) => ({
      salesOrderLineId: m.salesOrderLineId,
      quantity: m.quantity,
    })),
    afterDispatchCommitted: async () => {
      await applyMailroomPostDispatch(
        companyId,
        userId,
        input.salesOrderId,
        dispatchedAt,
        reasons,
      );
    },
  });
}

/** @deprecated Use confirmMailroomDispatch */
export async function applyExternalInvoice(
  companyId: string,
  userId: string,
  role: string,
  documentId: string,
  input: { fleetVehicleId?: string; matches: ConfirmMailroomDispatchInput['matches'] } & Partial<
    ConfirmMailroomDispatchInput
  >,
) {
  if (!input.fleetVehicleId) {
    throw ApiError.badRequest('Select a vehicle and confirm dispatch from the mailroom modal');
  }
  return confirmMailroomDispatch(companyId, userId, role, documentId, {
    fleetVehicleId: input.fleetVehicleId,
    driverName: input.driverName,
    transportMode: input.transportMode,
    transporterName: input.transporterName,
    matches: input.matches,
  });
}