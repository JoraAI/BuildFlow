import { useCallback, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuthStore } from '@/stores/auth.store';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';
import {
  DEFAULT_MAILROOM_COLUMN_ORDER,
  defaultMailroomBoardLayout,
  normalizeMailroomBoardLayout,
  type MailroomBoardLayoutPrefs,
  type MailroomColumnDisplayMode,
  type MailroomBoardFlow,
  defaultColumnPositionsForOrder,
  enforceMailroomWorkflowColumnOrder,
  MAILROOM_COLUMN_BODY_MIN_PX,
  MAILROOM_COLUMN_BODY_MAX_PX,
} from '@/components/inventory/mailroom-board-layout';

const STORAGE_PREFIX = 'inventory.mailroom.boardLayout.v1';

export function useMailroomBoardLayout() {
  const userId = useAuthStore((s) => s.user?.id);
  const [layout, setLayoutState] = useState<MailroomBoardLayoutPrefs>(() =>
    defaultMailroomBoardLayout(),
  );
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!userId) {
        setReady(true);
        return;
      }
      try {
        const raw = await AsyncStorage.getItem(`${STORAGE_PREFIX}:${userId}`);
        if (!cancelled && raw) {
          setLayoutState(normalizeMailroomBoardLayout(JSON.parse(raw)));
        }
      } catch {
        /* default */
      } finally {
        if (!cancelled) setReady(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const persist = useCallback(
    (next: MailroomBoardLayoutPrefs) => {
      setLayoutState(next);
      if (userId) {
        void AsyncStorage.setItem(`${STORAGE_PREFIX}:${userId}`, JSON.stringify(next));
      }
    },
    [userId],
  );

  const orderedColumnIds = useMemo(() => layout.columnOrder, [layout.columnOrder]);

  const reorderColumn = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
      const order = [...layout.columnOrder];
      if (fromIndex >= order.length || toIndex >= order.length) return;
      const [moved] = order.splice(fromIndex, 1);
      const insertAt = toIndex > fromIndex ? toIndex - 1 : toIndex;
      order.splice(insertAt, 0, moved!);
      const columnOrder =
        (layout.boardFlow ?? 'horizontal') === 'free'
          ? order
          : enforceMailroomWorkflowColumnOrder(order);
      persist({ ...layout, columnOrder });
    },
    [layout, persist],
  );

  const setColumnMode = useCallback(
    (columnId: MailroomColumnId, mode: MailroomColumnDisplayMode, widthPx?: number) => {
      const columns = { ...layout.columns };
      const prev = columns[columnId];
      if (mode === 'normal') {
        columns[columnId] = {
          mode: 'normal',
          ...(prev?.bodyHeightPx != null ? { bodyHeightPx: prev.bodyHeightPx } : {}),
        };
      } else if (mode === 'collapsed') {
        columns[columnId] = {
          mode: 'collapsed',
          ...(prev?.bodyHeightPx != null ? { bodyHeightPx: prev.bodyHeightPx } : {}),
        };
      } else {
        columns[columnId] = {
          mode: 'expanded',
          widthPx: widthPx ?? prev?.widthPx,
          ...(prev?.bodyHeightPx != null ? { bodyHeightPx: prev.bodyHeightPx } : {}),
        };
      }
      persist({ ...layout, columns });
    },
    [layout, persist],
  );

  const setColumnWidth = useCallback(
    (columnId: MailroomColumnId, widthPx: number) => {
      const columns = { ...layout.columns };
      const prev = columns[columnId];
      columns[columnId] = {
        mode: prev?.mode === 'collapsed' ? 'expanded' : prev?.mode === 'normal' ? 'expanded' : (prev?.mode ?? 'expanded'),
        widthPx,
        ...(prev?.bodyHeightPx != null ? { bodyHeightPx: prev.bodyHeightPx } : {}),
      };
      persist({ ...layout, columns });
    },
    [layout, persist],
  );

  const setColumnBodyHeight = useCallback(
    (columnId: MailroomColumnId, bodyHeightPx: number) => {
      const columns = { ...layout.columns };
      const prev = columns[columnId] ?? { mode: 'normal' as const };
      const clamped = Math.min(
        MAILROOM_COLUMN_BODY_MAX_PX,
        Math.max(MAILROOM_COLUMN_BODY_MIN_PX, Math.round(bodyHeightPx)),
      );
      columns[columnId] = { ...prev, bodyHeightPx: clamped };
      persist({ ...layout, columns });
    },
    [layout, persist],
  );

  const setBoardFlow = useCallback(
    (boardFlow: MailroomBoardFlow, seedStack: 'vertical' | 'horizontal' | 'auto' = 'auto') => {
      const prevFlow = layout.boardFlow ?? 'horizontal';
      let columnPositions = layout.columnPositions;
      const columnOrder =
        boardFlow === 'free'
          ? layout.columnOrder
          : enforceMailroomWorkflowColumnOrder(layout.columnOrder);
      if (boardFlow === 'free') {
        const stackFrom =
          seedStack === 'auto'
            ? prevFlow === 'vertical'
              ? 'vertical'
              : 'horizontal'
            : seedStack;
        const seeded = defaultColumnPositionsForOrder(
          columnOrder,
          layout.columns,
          stackFrom,
        );
        columnPositions = { ...seeded, ...columnPositions };
      }
      persist({ ...layout, boardFlow, columnOrder, columnPositions });
    },
    [layout, persist],
  );

  const setColumnPosition = useCallback(
    (columnId: MailroomColumnId, x: number, y: number) => {
      const columnPositions: MailroomBoardLayoutPrefs['columnPositions'] = {
        ...layout.columnPositions,
        [columnId]: {
          x: Math.max(0, Math.round(x)),
          y: Math.max(0, Math.round(y)),
        },
      };
      persist({ ...layout, boardFlow: 'free', columnPositions });
    },
    [layout, persist],
  );

  const resetLayout = useCallback(() => {
    persist(defaultMailroomBoardLayout());
  }, [persist]);

  return {
    ready,
    layout,
    boardFlow: layout.boardFlow ?? 'horizontal',
    columnPositions: layout.columnPositions,
    orderedColumnIds,
    reorderColumn,
    setColumnMode,
    setColumnWidth,
    setColumnBodyHeight,
    setBoardFlow,
    setColumnPosition,
    resetLayout,
    defaultOrder: DEFAULT_MAILROOM_COLUMN_ORDER,
  };
}