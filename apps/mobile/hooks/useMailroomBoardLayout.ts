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
      persist({ ...layout, columnOrder: order });
    },
    [layout, persist],
  );

  const setColumnMode = useCallback(
    (columnId: MailroomColumnId, mode: MailroomColumnDisplayMode, widthPx?: number) => {
      const columns = { ...layout.columns };
      const prevWidth = columns[columnId]?.widthPx;
      columns[columnId] = {
        mode,
        ...(widthPx != null
          ? { widthPx }
          : prevWidth != null
            ? { widthPx: prevWidth }
            : {}),
      };
      persist({ ...layout, columns });
    },
    [layout, persist],
  );

  const setColumnWidth = useCallback(
    (columnId: MailroomColumnId, widthPx: number) => {
      const columns = { ...layout.columns };
      const mode = columns[columnId]?.mode ?? 'normal';
      columns[columnId] = { mode: mode === 'collapsed' ? 'expanded' : mode, widthPx };
      persist({ ...layout, columns });
    },
    [layout, persist],
  );

  const resetLayout = useCallback(() => {
    persist(defaultMailroomBoardLayout());
  }, [persist]);

  return {
    ready,
    layout,
    orderedColumnIds,
    reorderColumn,
    setColumnMode,
    setColumnWidth,
    resetLayout,
    defaultOrder: DEFAULT_MAILROOM_COLUMN_ORDER,
  };
}