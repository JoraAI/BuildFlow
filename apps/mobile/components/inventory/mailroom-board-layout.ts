import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';

export type MailroomColumnDisplayMode = 'normal' | 'expanded' | 'collapsed';

export type MailroomColumnLayoutPrefs = {
  mode: MailroomColumnDisplayMode;
  /** Explicit column width (drag resize or widen control). */
  widthPx?: number;
  /** Scrollable card list height inside the column. */
  bodyHeightPx?: number;
};

export type MailroomBoardFlow = 'horizontal' | 'vertical' | 'free';

export type MailroomColumnPosition = { x: number; y: number };

export type MailroomColumnsMap = Partial<Record<MailroomColumnId, MailroomColumnLayoutPrefs>>;

export type MailroomColumnsByFlow = Record<MailroomBoardFlow, MailroomColumnsMap>;

export type MailroomBoardLayoutPrefs = {
  version: 2;
  columnOrder: MailroomColumnId[];
  /** Per layout mode — side-by-side, stacked, and free each keep their own sizes. */
  columnsByFlow: MailroomColumnsByFlow;
  /** Horizontal / vertical flow, or free x/y canvas (web). */
  boardFlow?: MailroomBoardFlow;
  columnPositions?: Partial<Record<MailroomColumnId, MailroomColumnPosition>>;
};

/** @deprecated v1 field; migrated into {@link columnsByFlow} on load. */
type MailroomBoardLayoutPrefsV1 = {
  version?: 1;
  columnOrder?: MailroomColumnId[];
  columns?: MailroomColumnsMap;
  boardFlow?: MailroomBoardFlow;
  columnPositions?: Partial<Record<MailroomColumnId, MailroomColumnPosition>>;
};

export function emptyMailroomColumnsByFlow(): MailroomColumnsByFlow {
  return { horizontal: {}, vertical: {}, free: {} };
}

export function columnsForBoardFlow(
  prefs: MailroomBoardLayoutPrefs,
  flow: MailroomBoardFlow = prefs.boardFlow ?? 'horizontal',
): MailroomColumnsMap {
  return prefs.columnsByFlow?.[flow] ?? {};
}

export const MAILROOM_CANVAS_GAP_PX = 16;
export const MAILROOM_CANVAS_HEADER_CHROME_PX = 88;

export const MAILROOM_COLUMN_DRAG_MIME = 'application/x-mailroom-column';

export const DEFAULT_MAILROOM_COLUMN_ORDER: MailroomColumnId[] = [
  'po',
  'to_be_dispatched',
  'packing',
  'dispatched',
  'partial_dispatched',
];

/** Clerk workflow: lane order left-to-right / top-to-bottom. */
export const MAILROOM_WORKFLOW_COLUMN_RANK: Record<MailroomColumnId, number> = {
  po: 0,
  to_be_dispatched: 1,
  packing: 2,
  dispatched: 3,
  partial_dispatched: 4,
};

/** Keep lanes in workflow order (partial after dispatched, etc.). */
export function enforceMailroomWorkflowColumnOrder(order: MailroomColumnId[]): MailroomColumnId[] {
  const unique = [...new Set(order.filter((id) => DEFAULT_MAILROOM_COLUMN_ORDER.includes(id)))];
  for (const id of DEFAULT_MAILROOM_COLUMN_ORDER) {
    if (!unique.includes(id)) unique.push(id);
  }
  return unique.sort((a, b) => MAILROOM_WORKFLOW_COLUMN_RANK[a] - MAILROOM_WORKFLOW_COLUMN_RANK[b]);
}

export const MAILROOM_COLUMN_MIN_PX = 260;
export const MAILROOM_COLUMN_COLLAPSED_PX = 52;
export const MAILROOM_COLUMN_EXPANDED_PX = 360;
export const MAILROOM_COLUMN_BODY_MIN_PX = 280;
export const MAILROOM_COLUMN_BODY_MAX_PX = 900;
export const MAILROOM_COLUMN_BODY_DEFAULT_PX = 480;

export function defaultMailroomBoardLayout(): MailroomBoardLayoutPrefs {
  return {
    version: 2,
    columnOrder: [...DEFAULT_MAILROOM_COLUMN_ORDER],
    columnsByFlow: emptyMailroomColumnsByFlow(),
  };
}

function normalizeMailroomColumnsMap(raw: unknown): MailroomColumnsMap {
  const columns: MailroomColumnsMap = {};
  if (!raw || typeof raw !== 'object') return columns;
  for (const id of DEFAULT_MAILROOM_COLUMN_ORDER) {
    const c = (raw as Record<string, MailroomColumnLayoutPrefs>)[id];
    if (!c || typeof c !== 'object') continue;
    const mode =
      c.mode === 'expanded' || c.mode === 'collapsed' || c.mode === 'normal' ? c.mode : 'normal';
    columns[id] = {
      mode,
      ...(typeof c.widthPx === 'number' && c.widthPx > MAILROOM_COLUMN_COLLAPSED_PX
        ? { widthPx: Math.min(640, Math.round(c.widthPx)) }
        : {}),
      ...(typeof c.bodyHeightPx === 'number'
        ? {
            bodyHeightPx: Math.min(
              MAILROOM_COLUMN_BODY_MAX_PX,
              Math.max(MAILROOM_COLUMN_BODY_MIN_PX, Math.round(c.bodyHeightPx)),
            ),
          }
        : {}),
    };
  }
  return columns;
}

function cloneColumnsMap(source: MailroomColumnsMap): MailroomColumnsMap {
  const out: MailroomColumnsMap = {};
  for (const id of DEFAULT_MAILROOM_COLUMN_ORDER) {
    const c = source[id];
    if (c) out[id] = { ...c };
  }
  return out;
}

function normalizeColumnsByFlow(
  raw: Partial<MailroomBoardLayoutPrefsV1> & Pick<Partial<MailroomBoardLayoutPrefs>, 'columnsByFlow'>,
): MailroomColumnsByFlow {
  const base = emptyMailroomColumnsByFlow();
  if (raw.columnsByFlow && typeof raw.columnsByFlow === 'object') {
    const by = raw.columnsByFlow;
    return {
      horizontal: normalizeMailroomColumnsMap(by.horizontal),
      vertical: normalizeMailroomColumnsMap(by.vertical),
      free: normalizeMailroomColumnsMap(by.free),
    };
  }
  const legacy = normalizeMailroomColumnsMap(raw.columns);
  if (Object.keys(legacy).length === 0) return base;
  return {
    horizontal: cloneColumnsMap(legacy),
    vertical: cloneColumnsMap(legacy),
    free: cloneColumnsMap(legacy),
  };
}

export function normalizeMailroomBoardLayout(
  raw: unknown,
): MailroomBoardLayoutPrefs {
  const base = defaultMailroomBoardLayout();
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Partial<MailroomBoardLayoutPrefs> & MailroomBoardLayoutPrefsV1;
  const order = Array.isArray(o.columnOrder) ? o.columnOrder.filter(Boolean) : [];
  const unique = new Set<MailroomColumnId>();
  const columnOrder: MailroomColumnId[] = [];
  for (const id of order) {
    if (!DEFAULT_MAILROOM_COLUMN_ORDER.includes(id as MailroomColumnId)) continue;
    const cid = id as MailroomColumnId;
    if (unique.has(cid)) continue;
    unique.add(cid);
    columnOrder.push(cid);
  }
  for (const id of DEFAULT_MAILROOM_COLUMN_ORDER) {
    if (!unique.has(id)) columnOrder.push(id);
  }
  const boardFlowNorm: MailroomBoardFlow =
    o.boardFlow === 'vertical' || o.boardFlow === 'free' ? o.boardFlow : 'horizontal';
  const columnOrderSorted =
    boardFlowNorm === 'free'
      ? columnOrder
      : enforceMailroomWorkflowColumnOrder(columnOrder);
  const columnsByFlow = normalizeColumnsByFlow(o);
  const boardFlow = boardFlowNorm;

  const columnPositions: MailroomBoardLayoutPrefs['columnPositions'] = {};
  if (o.columnPositions && typeof o.columnPositions === 'object') {
    for (const id of DEFAULT_MAILROOM_COLUMN_ORDER) {
      const p = (o.columnPositions as Record<string, MailroomColumnPosition>)[id];
      if (!p || typeof p !== 'object') continue;
      if (typeof p.x !== 'number' || typeof p.y !== 'number') continue;
      columnPositions[id] = {
        x: Math.max(0, Math.round(p.x)),
        y: Math.max(0, Math.round(p.y)),
      };
    }
  }

  return {
    version: 2,
    columnOrder: columnOrderSorted,
    columnsByFlow,
    boardFlow,
    ...(Object.keys(columnPositions).length > 0 ? { columnPositions } : {}),
  };
}

/** Cap lane width on narrow viewports so the board stays scrollable and readable. */
export function mailroomColumnWidthForViewport(
  columnId: MailroomColumnId,
  columns: MailroomColumnsMap,
  viewportWidth: number,
  narrow = false,
): number {
  const pref = mailroomColumnWidthPx(columnId, columns);
  if (!narrow) return pref;
  const max = Math.max(MAILROOM_COLUMN_MIN_PX, Math.round(viewportWidth) - 24);
  return Math.min(pref, max);
}

export function mailroomColumnWidthPx(
  columnId: MailroomColumnId,
  columns: MailroomColumnsMap,
): number {
  const pref = columns?.[columnId];
  if (pref?.mode === 'collapsed') return MAILROOM_COLUMN_COLLAPSED_PX;
  if (typeof pref?.widthPx === 'number') return pref.widthPx;
  if (pref?.mode === 'expanded') return MAILROOM_COLUMN_EXPANDED_PX;
  return MAILROOM_COLUMN_MIN_PX;
}

export function mailroomColumnBodyHeightPx(
  columnId: MailroomColumnId,
  columns: MailroomColumnsMap,
): number {
  const h = columns?.[columnId]?.bodyHeightPx;
  if (typeof h === 'number') return h;
  return MAILROOM_COLUMN_BODY_DEFAULT_PX;
}

/** Grid track size: fixed px when user set width, else flexible minmax. */
export function mailroomColumnCanvasHeightEstimate(
  columnId: MailroomColumnId,
  columns: MailroomColumnsMap,
): number {
  return MAILROOM_CANVAS_HEADER_CHROME_PX + mailroomColumnBodyHeightPx(columnId, columns) + 28;
}

/** Seed canvas coords from current lane order (row or stack). */
export function defaultColumnPositionsForOrder(
  order: MailroomColumnId[],
  columns: MailroomColumnsMap,
  fromFlow: MailroomBoardFlow = 'horizontal',
): Partial<Record<MailroomColumnId, MailroomColumnPosition>> {
  const out: Partial<Record<MailroomColumnId, MailroomColumnPosition>> = {};
  if (fromFlow === 'vertical') {
    let y = 0;
    for (const id of order) {
      out[id] = { x: 0, y };
      y += mailroomColumnCanvasHeightEstimate(id, columns) + MAILROOM_CANVAS_GAP_PX;
    }
    return out;
  }
  let x = 0;
  for (const id of order) {
    out[id] = { x, y: 0 };
    x += mailroomColumnWidthPx(id, columns) + MAILROOM_CANVAS_GAP_PX;
  }
  return out;
}

function mailroomColumnTrackWidthPx(
  id: MailroomColumnId,
  columns: MailroomColumnsMap,
): number {
  const pref = columns?.[id];
  if (pref?.mode === 'collapsed') return MAILROOM_COLUMN_COLLAPSED_PX;
  const explicitW =
    typeof pref?.widthPx === 'number'
      ? pref.widthPx
      : pref?.mode === 'expanded'
        ? MAILROOM_COLUMN_EXPANDED_PX
        : null;
  if (explicitW != null) {
    return Math.max(MAILROOM_COLUMN_MIN_PX, Math.min(640, explicitW));
  }
  return MAILROOM_COLUMN_MIN_PX;
}

/** Minimum scroll width for a horizontal side-by-side lane row (px tracks + gaps). */
export function mailroomBoardHorizontalMinWidth(
  order: MailroomColumnId[],
  columns: MailroomColumnsMap,
  gapPx = 12,
): number {
  if (order.length === 0) return 0;
  const tracks = order.reduce((sum, id) => sum + mailroomColumnTrackWidthPx(id, columns), 0);
  return tracks + gapPx * Math.max(0, order.length - 1);
}

export function gridTemplateForColumns(
  order: MailroomColumnId[],
  columns: MailroomColumnsMap,
  opts?: { fixedTracks?: boolean },
): string {
  const parts = order.map((id) => {
    const w = mailroomColumnTrackWidthPx(id, columns);
    if (opts?.fixedTracks) {
      return `${w}px`;
    }
    const pref = columns?.[id];
    const explicitW =
      typeof pref?.widthPx === 'number'
        ? pref.widthPx
        : pref?.mode === 'expanded'
          ? MAILROOM_COLUMN_EXPANDED_PX
          : null;
    if (pref?.mode === 'collapsed' || explicitW != null) {
      return `${w}px`;
    }
    return `minmax(${MAILROOM_COLUMN_MIN_PX}px, 1fr)`;
  });
  return parts.join(' ');
}