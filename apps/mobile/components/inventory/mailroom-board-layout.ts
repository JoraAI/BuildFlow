import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';

export type MailroomColumnDisplayMode = 'normal' | 'expanded' | 'collapsed';

export type MailroomColumnLayoutPrefs = {
  mode: MailroomColumnDisplayMode;
  /** Pixel width when expanded (normal uses grid minmax). */
  widthPx?: number;
};

export type MailroomBoardLayoutPrefs = {
  version: 1;
  columnOrder: MailroomColumnId[];
  columns: Partial<Record<MailroomColumnId, MailroomColumnLayoutPrefs>>;
};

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
      };
    }
  }
  return { version: 1, columnOrder, columns };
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

export function gridTemplateForColumns(
  order: MailroomColumnId[],
  columns: MailroomBoardLayoutPrefs['columns'],
): string {
  const parts = order.map((id) => {
    const pref = columns?.[id];
    if (pref?.mode === 'collapsed') return `${MAILROOM_COLUMN_COLLAPSED_PX}px`;
    if (pref?.mode === 'expanded') {
      const w = pref.widthPx ?? MAILROOM_COLUMN_EXPANDED_PX;
      return `minmax(${Math.max(MAILROOM_COLUMN_MIN_PX, w)}px, 1.35fr)`;
    }
    return `minmax(${MAILROOM_COLUMN_MIN_PX}px, 1fr)`;
  });
  return parts.join(' ');
}