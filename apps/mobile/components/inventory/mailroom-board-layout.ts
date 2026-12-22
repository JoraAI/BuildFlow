import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';

export type MailroomColumnDisplayMode = 'normal' | 'expanded' | 'collapsed';

export type MailroomColumnLayoutPrefs = {
  mode: MailroomColumnDisplayMode;
  /** Explicit column width (drag resize or widen control). */
  widthPx?: number;
  /** Scrollable card list height inside the column. */
  bodyHeightPx?: number;
};

export type MailroomBoardFlow = 'horizontal' | 'vertical';

export type MailroomBoardLayoutPrefs = {
  version: 1;
  columnOrder: MailroomColumnId[];
  columns: Partial<Record<MailroomColumnId, MailroomColumnLayoutPrefs>>;
  /** Horizontal = side-by-side lanes; vertical = stacked sections (move below/above). */
  boardFlow?: MailroomBoardFlow;
};

export const MAILROOM_COLUMN_DRAG_MIME = 'application/x-mailroom-column';

export const DEFAULT_MAILROOM_COLUMN_ORDER: MailroomColumnId[] = [
  'po',
  'to_be_dispatched',
  'packing',
  'dispatched',
  'partial_dispatched',
];

export const MAILROOM_COLUMN_MIN_PX = 260;
export const MAILROOM_COLUMN_COLLAPSED_PX = 52;
export const MAILROOM_COLUMN_EXPANDED_PX = 360;
export const MAILROOM_COLUMN_BODY_MIN_PX = 280;
export const MAILROOM_COLUMN_BODY_MAX_PX = 900;
export const MAILROOM_COLUMN_BODY_DEFAULT_PX = 480;

export function defaultMailroomBoardLayout(): MailroomBoardLayoutPrefs {
  return {
    version: 1,
    columnOrder: [...DEFAULT_MAILROOM_COLUMN_ORDER],
    columns: {},
  };
}

export function normalizeMailroomBoardLayout(
  raw: unknown,
): MailroomBoardLayoutPrefs {
  const base = defaultMailroomBoardLayout();
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Partial<MailroomBoardLayoutPrefs>;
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
  const columns: MailroomBoardLayoutPrefs['columns'] = {};
  if (o.columns && typeof o.columns === 'object') {
    for (const id of DEFAULT_MAILROOM_COLUMN_ORDER) {
      const c = (o.columns as Record<string, MailroomColumnLayoutPrefs>)[id];
      if (!c || typeof c !== 'object') continue;
      const mode =
        c.mode === 'expanded' || c.mode === 'collapsed' || c.mode === 'normal'
          ? c.mode
          : 'normal';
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
  }
  const boardFlow: MailroomBoardFlow =
    o.boardFlow === 'vertical' ? 'vertical' : 'horizontal';
  return { version: 1, columnOrder, columns, boardFlow };
}

export function mailroomColumnWidthPx(
  columnId: MailroomColumnId,
  columns: MailroomBoardLayoutPrefs['columns'],
): number {
  const pref = columns?.[columnId];
  if (pref?.mode === 'collapsed') return MAILROOM_COLUMN_COLLAPSED_PX;
  if (typeof pref?.widthPx === 'number') return pref.widthPx;
  if (pref?.mode === 'expanded') return MAILROOM_COLUMN_EXPANDED_PX;
  return MAILROOM_COLUMN_MIN_PX;
}

export function mailroomColumnBodyHeightPx(
  columnId: MailroomColumnId,
  columns: MailroomBoardLayoutPrefs['columns'],
): number {
  const h = columns?.[columnId]?.bodyHeightPx;
  if (typeof h === 'number') return h;
  return MAILROOM_COLUMN_BODY_DEFAULT_PX;
}

/** Grid track size: fixed px when user set width, else flexible minmax. */
export function gridTemplateForColumns(
  order: MailroomColumnId[],
  columns: MailroomBoardLayoutPrefs['columns'],
): string {
  const parts = order.map((id) => {
    const pref = columns?.[id];
    if (pref?.mode === 'collapsed') return `${MAILROOM_COLUMN_COLLAPSED_PX}px`;
    const explicitW =
      typeof pref?.widthPx === 'number'
        ? pref.widthPx
        : pref?.mode === 'expanded'
          ? MAILROOM_COLUMN_EXPANDED_PX
          : null;
    if (explicitW != null) {
      return `${Math.max(MAILROOM_COLUMN_MIN_PX, Math.min(640, explicitW))}px`;
    }
    return `minmax(${MAILROOM_COLUMN_MIN_PX}px, 1fr)`;
  });
  return parts.join(' ');
}