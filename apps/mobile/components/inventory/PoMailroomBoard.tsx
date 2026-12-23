/**
 * Enterprise IM — PO mailroom kanban (open → packaging → dispatched).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, Platform, Pressable, PanResponder, Animated, Easing, Dimensions, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import type { DropResult } from '@hello-pangea/dnd';
import { useRouter } from 'expo-router';
import { Button, LoadingSkeleton, toast } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useMailroomBoard,
  usePatchMailroomLane,
  type MailroomBoard,
  type MailroomPoCard,
  type MailroomBoardLine,
} from '@/services/inbound-orders.queries';
import {
  PoMailroomPoCard,
  PoMailroomDragGrip,
  PoMailroomLineRow,
  poLabelFromCard,
} from '@/components/inventory/PoMailroomPoCard';
import {
  MAILROOM_COLUMNS,
  cardsForColumn,
  findMailroomPoCard,
  mailroomColumnForDroppable,
  parseInboundDraggableId,
  type MailroomColumnId,
} from '@/components/inventory/mailroom-queue-lanes';
import { PoMailroomIncomingCard } from '@/components/inventory/PoMailroomIncomingCard';
import { InboundOrderReviewModal } from '@/components/inventory/InboundOrderReviewModal';
import { mailroomIncomingStubMessage } from '@/components/inventory/mailroom-incoming-stub';
import {
  useInboundOrder,
  useDeleteInboundOrder,
  type MailroomIncomingRow,
} from '@/services/inbound-orders.queries';
import {
  MailroomDispatchConfirmModal,
  type MailroomDispatchPreset,
} from '@/components/inventory/MailroomDispatchConfirmModal';
import {
  MailroomPartialReasonModal,
  type PartialReasonRow,
} from '@/components/inventory/MailroomPartialReasonModal';
import { MailroomPoDetailDrawer } from '@/components/inventory/MailroomPoDetailDrawer';
import { MailroomColumnReorderSheet } from '@/components/inventory/MailroomColumnReorderSheet';
import { MailroomColumnResizeHandle } from '@/components/inventory/MailroomColumnResizeHandle';
import { mailroomDragTransitionAllowed } from '@/components/inventory/mailroom-queue-lanes';
import { mailroomLineIdsForPoDrag } from '@/components/inventory/mailroom-line-ids';
import {
  DEFAULT_MAILROOM_BOARD_FILTERS,
  MailroomBoardFilterBar,
  isMailroomBoardFiltered,
  mailroomBoardFiltersToApi,
  type MailroomBoardFilterState,
} from '@/components/inventory/MailroomBoardFilterBar';
import { errorMessageFromUnknown } from '@/utils/validation-errors';
import { confirmThenRun } from '@/utils/confirm';
import { useMailroomBoardLayout } from '@/hooks/useMailroomBoardLayout';
import {
  gridTemplateForColumns,
  defaultColumnPositionsForOrder,
  mailroomColumnWidthPx,
  mailroomColumnWidthForViewport,
  mailroomColumnBodyHeightPx,
  mailroomColumnCanvasHeightEstimate,
  mailroomBoardHorizontalMinWidth,
  MAILROOM_COLUMN_EXPANDED_PX,
} from '@/components/inventory/mailroom-board-layout';
import { MailroomFreeBoardCanvas } from '@/components/inventory/MailroomFreeBoardCanvas';
import { MailroomColumnBodyResizeHandle } from '@/components/inventory/MailroomColumnBodyResizeHandle';
import { countVisibleMailroomCards } from '@/components/inventory/mailroom-board-client-filters';
import { downloadMailroomBoardCsv } from '@/services/report-download';
import {
  mailroomColumnHeaderStats,
  type MailroomColumnHeaderStats,
} from '@/components/inventory/mailroom-column-stats';
import {
  MailroomColumnHeader,
  MailroomCollapsedColumnRail,
} from '@/components/inventory/MailroomColumnHeader';
import { WorkflowDockingStation } from '@/components/inventory/WorkflowDockingStation';
import { transitionWorkflowDockState, type WorkflowDockState } from '@/components/inventory/workflow-dock-state';

function SummaryCard({ label, value, tone }: { label: string; value: number; tone?: 'danger' | 'warning' }) {
  return (
    <View className="flex-1 min-w-[72px] bg-card border border-border rounded-xl p-3">
      <Text
        className={`text-xl font-bold ${tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-amber-600' : 'text-text'}`}
      >
        {value}
      </Text>
      <Text className="text-[10px] text-muted mt-0.5">{label}</Text>
    </View>
  );
}

function DashboardSummary({ summary }: { summary: MailroomBoard['summary'] | undefined }) {
  if (!summary) return null;
  return (
    <View className="pt-2 pb-2">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingRight: 16 }}
      >
        <SummaryCard label="Total Active POs" value={summary.totalActivePoCount ?? 0} />
        <SummaryCard label="PO" value={summary.poCount ?? summary.incomingPoCount ?? 0} />
        <SummaryCard label="To be Dispatched" value={summary.toBeDispatchedCount ?? summary.openPoCount} />
        <SummaryCard label="Packing" value={summary.packingCount ?? summary.packagingPoCount} />
        <SummaryCard label="Dispatched" value={summary.dispatchedPoCount} />
        <SummaryCard label="Partial Dispatched" value={summary.partialDispatchedCount ?? 0} />
        <SummaryCard label="Overdue Items" value={summary.overduePartialItems ?? 0} tone="danger" />
      </ScrollView>
    </View>
  );
}

export function PoMailroomBoard() {
  const router = useRouter();
  const safeAreaInsets = useSafeAreaInsets();
  const { isPhone, isDesktop, width: viewportWidth } = useViewport();
  const phoneSectionWidth = viewportWidth * 0.9;
  const phoneSectionMinHeight = Dimensions.get('window').height * 0.6;
  const [boardFilters, setBoardFilters] = useState<MailroomBoardFilterState>(() => ({
    ...DEFAULT_MAILROOM_BOARD_FILTERS,
    stage: isPhone ? 'po' : 'all',
  }));
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(boardFilters.q.trim()), 300);
    return () => clearTimeout(t);
  }, [boardFilters.q]);
  const apiBoardFilters = useMemo(
    () => mailroomBoardFiltersToApi(boardFilters, debouncedSearch),
    [boardFilters, debouncedSearch],
  );
  const board = useMailroomBoard(true, apiBoardFilters);
  const boardLayout = useMailroomBoardLayout();
  const patchLane = usePatchMailroomLane();
  const qc = useQueryClient();
  const [expandedPoIds, setExpandedPoIds] = useState<Set<string>>(() => new Set());
  const [dispatchPreset, setDispatchPreset] = useState<MailroomDispatchPreset | null>(null);
  const [partialPreset, setPartialPreset] = useState<{
    card: MailroomPoCard;
    lineIds: string[];
  } | null>(null);
  const [detailSalesOrderId, setDetailSalesOrderId] = useState<string | null>(null);
  const [mobileDrag, setMobileDrag] = useState<{
    sourceColumn: MailroomColumnId;
    card: MailroomPoCard;
    line: MailroomBoardLine | null;
    x: number;
    y: number;
  } | null>(null);
  const [mobileDockStates, setMobileDockStates] = useState<Partial<Record<MailroomColumnId, WorkflowDockState>>>({});
  // Keep terminal feedback visible briefly, then return the station to its
  // ready state. This also covers confirmation flows completed by modal callbacks.
  useEffect(() => {
    const timers = Object.entries(mobileDockStates)
      .filter((entry): entry is [MailroomColumnId, 'accepted' | 'error'] =>
        entry[1] === 'accepted' || entry[1] === 'error',
      )
      .map(([target]) =>
        setTimeout(() => {
          setMobileDockStates((current) =>
            current[target] === 'accepted' || current[target] === 'error'
              ? { ...current, [target]: 'idle' }
              : current,
          );
        }, 1800),
      );
    return () => timers.forEach(clearTimeout);
  }, [mobileDockStates]);
  const [mobilePoFlight, setMobilePoFlight] = useState<{ card: MailroomPoCard; target: MailroomColumnId } | null>(null);
  const poFlightX = React.useRef(new Animated.Value(0)).current;
  const poFlightY = React.useRef(new Animated.Value(0)).current;
  const poFlightScale = React.useRef(new Animated.Value(1)).current;
  const poFlightOpacity = React.useRef(new Animated.Value(1)).current;
  const targetDockEntrance = React.useRef(new Animated.Value(1)).current;
  const [mobileIncomingDrag, setMobileIncomingDrag] = useState<{ id: string; x: number; y: number } | null>(
    null,
  );
  const [reviewInboundId, setReviewInboundId] = useState<string | null>(null);
  const [columnReorderId, setColumnReorderId] = useState<MailroomColumnId | null>(null);
  const deleteInbound = useDeleteInboundOrder();
  const reviewDetail = useInboundOrder(reviewInboundId);

  const boardData = board.data;
  const needsReview: MailroomIncomingRow[] = boardData?.needsReview ?? [];
  const summary = boardData?.summary;

  const emptyBoard: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'> = {
    openPos: [],
    yetToDispatch: [],
    partialDispatched: [],
    dispatched: [],
  };
  const columnsRaw = boardData
    ? {
        ...boardData,
        partialDispatched: boardData.partialDispatched ?? [],
      }
    : { ...emptyBoard, needsReview: [], summary: undefined };

  const columns = columnsRaw;

  const orderedColumnMetas = useMemo(() => {
    const byId = new Map(MAILROOM_COLUMNS.map((c) => [c.column, c]));
    return boardLayout.orderedColumnIds
      .map((id) => byId.get(id))
      .filter((c): c is (typeof MAILROOM_COLUMNS)[number] => Boolean(c));
  }, [boardLayout.orderedColumnIds]);

  const [mobileStage, setMobileStage] = useState<MailroomColumnId>('po');
  useEffect(() => {
    if (boardFilters.stage !== 'all') {
      setMobileStage(boardFilters.stage);
      return;
    }
    setMobileStage((prev) => {
      if (orderedColumnMetas.some((c) => c.column === prev)) return prev;
      return orderedColumnMetas[0]?.column ?? 'po';
    });
  }, [boardFilters.stage, orderedColumnMetas]);
  const mobileStageIndex = orderedColumnMetas.findIndex((c) => c.column === mobileStage);
  const mobileStagePan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          isPhone &&
          boardFilters.stage === 'all' &&
          Math.abs(gesture.dx) > 34 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.35,
        onPanResponderRelease: (_event, gesture) => {
          if (Math.abs(gesture.dx) < 55 || orderedColumnMetas.length < 2) return;
          const direction = gesture.dx < 0 ? 1 : -1;
          const nextIndex = Math.max(
            0,
            Math.min(orderedColumnMetas.length - 1, mobileStageIndex + direction),
          );
          if (nextIndex !== mobileStageIndex) {
            setMobileStage(orderedColumnMetas[nextIndex].column);
          }
        },
      }),
    [isPhone, boardFilters.stage, orderedColumnMetas, mobileStageIndex],
  );

  const visibleMailroomColumns = useMemo(() => {
    let cols = orderedColumnMetas;
    if (boardFilters.stage !== 'all') {
      cols = cols.filter((c) => c.column === boardFilters.stage);
    }
    // Phone layout is always a single full-width stage, regardless of the
    // saved desktop board layout (including free-canvas layouts).
    if (isPhone) {
      const active = cols.find((c) => c.column === mobileStage) ?? cols[0];
      return active ? [active] : cols.slice(0, 1);
    }
    if ((boardLayout.boardFlow ?? 'horizontal') === 'free') return cols;
    const singleLaneChrome =
      Platform.OS !== 'web' && !isDesktop && (boardLayout.boardFlow ?? 'horizontal') !== 'horizontal';
    if (singleLaneChrome) {
      const active = cols.find((c) => c.column === mobileStage) ?? cols[0];
      return active ? [active] : cols.slice(0, 1);
    }
    return cols;
  }, [orderedColumnMetas, boardFilters.stage, boardLayout.boardFlow, isPhone, isDesktop, mobileStage]);

  const filteredPoCardCount = useMemo(() => {
    return countVisibleMailroomCards(
      columns,
      needsReview,
      visibleMailroomColumns.map((c) => c.column),
    );
  }, [visibleMailroomColumns, columns, needsReview]);

  const totalPoCardCount = summary?.totalActivePoCount ?? filteredPoCardCount;

  const boardFlow = boardLayout.boardFlow ?? 'horizontal';
  const horizontalBoardMinWidthPx = useMemo(
    () =>
      mailroomBoardHorizontalMinWidth(
        visibleMailroomColumns.map((c) => c.column),
        boardLayout.columnsForFlow,
      ),
    [visibleMailroomColumns, boardLayout.columnsForFlow],
  );
  const gridTemplateColumns = useMemo(
    () =>
      gridTemplateForColumns(
        visibleMailroomColumns.map((c) => c.column),
        boardLayout.columnsForFlow,
        {
          fixedTracks: boardFlow === 'horizontal' && !isDesktop,
        },
      ),
    [visibleMailroomColumns, boardLayout.columnsForFlow, boardFlow, isDesktop],
  );

  /** Drop lane onto another lane = move immediately below that lane (horizontal: to its right). */
  const handleColumnReorder = useCallback(
    (draggedId: MailroomColumnId, targetColumnId: MailroomColumnId) => {
      const order = boardLayout.orderedColumnIds;
      const fromIndex = order.indexOf(draggedId);
      const belowIndex = order.indexOf(targetColumnId);
      if (fromIndex < 0 || belowIndex < 0 || fromIndex === belowIndex) return;
      let toIndex = belowIndex + 1;
      if (fromIndex < toIndex) toIndex -= 1;
      boardLayout.reorderColumn(fromIndex, Math.min(toIndex, order.length - 1));
    },
    [boardLayout],
  );

  const handleToggleExpandedWidth = useCallback(
    (columnId: MailroomColumnId) => {
      const mode = boardLayout.columnsForFlow[columnId]?.mode ?? 'normal';
      if (mode === 'expanded') {
        boardLayout.setColumnMode(columnId, 'normal');
      } else {
        boardLayout.setColumnMode(columnId, 'expanded', MAILROOM_COLUMN_EXPANDED_PX);
      }
    },
    [boardLayout],
  );

  const handleCollapseToRail = useCallback(
    (columnId: MailroomColumnId) => {
      boardLayout.setColumnMode(columnId, 'collapsed');
    },
    [boardLayout],
  );

  const handleExpandFromCollapsed = useCallback(
    (columnId: MailroomColumnId) => {
      boardLayout.setColumnMode(columnId, 'normal');
    },
    [boardLayout],
  );

  const handleMoveColumnBefore = useCallback(
    (draggedId: MailroomColumnId, beforeColumnId: MailroomColumnId) => {
      handleColumnReorder(draggedId, beforeColumnId);
    },
    [handleColumnReorder],
  );

  const handleMoveColumnBelow = useCallback(
    (draggedId: MailroomColumnId, belowColumnId: MailroomColumnId) => {
      const order = boardLayout.orderedColumnIds;
      const fromIndex = order.indexOf(draggedId);
      const belowIndex = order.indexOf(belowColumnId);
      if (fromIndex < 0 || belowIndex < 0) return;
      let toIndex = belowIndex + 1;
      if (fromIndex < toIndex) toIndex -= 1;
      boardLayout.reorderColumn(fromIndex, Math.min(toIndex, order.length - 1));
    },
    [boardLayout],
  );

  const handleMoveColumnToEnd = useCallback(
    (draggedId: MailroomColumnId) => {
      const order = boardLayout.orderedColumnIds;
      const fromIndex = order.indexOf(draggedId);
      if (fromIndex < 0) return;
      boardLayout.reorderColumn(fromIndex, order.length - 1);
    },
    [boardLayout],
  );

  const columnHeaderExtras = (columnId: MailroomColumnId, reorderIndex: number) => ({
    reorderIndex,
    onToggleExpandedWidth: () => handleToggleExpandedWidth(columnId),
    onCollapseToRail: () => handleCollapseToRail(columnId),
    onExpandFromCollapsed: () => handleExpandFromCollapsed(columnId),
    onNativeReorderPress: () => setColumnReorderId(columnId),
  });

  useEffect(() => {
    setExpandedPoIds((prev) => {
      const next = new Set(prev);
      for (const c of columns.openPos) next.add(c.salesOrderId);
      if (next.size === 0) {
        const first = columns.yetToDispatch[0]?.salesOrderId ?? columns.dispatched[0]?.salesOrderId;
        if (first) next.add(first);
      }
      return next;
    });
  }, [columns.openPos, columns.yetToDispatch, columns.dispatched]);

  const togglePoExpanded = useCallback((salesOrderId: string) => {
    setExpandedPoIds((prev) => {
      const next = new Set(prev);
      if (next.has(salesOrderId)) next.delete(salesOrderId);
      else next.add(salesOrderId);
      return next;
    });
  }, []);

  const refreshBoard = useCallback(() => {
    void board.refetch();
  }, [board]);

  const resolveDragPayload = useCallback(
    (baseId: string, sourceColumn: MailroomColumnId): { card: MailroomPoCard; lineIds: string[] } | null => {
      if (!boardData) return null;
      if (baseId.startsWith('po-')) {
        const salesOrderId = baseId.slice(3);
        const card = findMailroomPoCard(boardData, salesOrderId, sourceColumn);
        if (!card) return null;
        return {
          card,
          lineIds: mailroomLineIdsForPoDrag(card, sourceColumn),
        };
      }
      if (baseId.startsWith('line-')) {
        const lineId = baseId.slice(5);
        for (const col of MAILROOM_COLUMNS) {
          if (col.column !== sourceColumn) continue;
          for (const card of cardsForColumn(col.column, boardData)) {
            const line = card.lines.find((l) => l.salesOrderLineId === lineId);
            if (line) return { card, lineIds: [lineId] };
          }
        }
      }
      return null;
    },
    [boardData],
  );

  const openIncomingReview = useCallback((inboundId: string) => {
    setReviewInboundId(inboundId);
  }, []);

  const applyMailroomMove = useCallback(
    async (
      srcColumn: MailroomColumnId,
      destColumn: MailroomColumnId,
      payload: { card: MailroomPoCard; lineIds: string[] },
      dragKind: 'po' | 'line',
    ): Promise<'completed' | 'confirmation' | 'failed'> => {
      const moveKind = srcColumn === 'to_be_dispatched' ? ('po' as const) : dragKind;
      if (!mailroomDragTransitionAllowed(srcColumn, destColumn)) {
        toast.error('That stage change is not allowed');
        return 'failed';
      }

      const destMeta = MAILROOM_COLUMNS.find((c) => c.column === destColumn);

      if (destColumn === 'dispatched') {
        if (srcColumn !== 'packing' && srcColumn !== 'partial_dispatched') return 'failed';
        const hasOutstanding = payload.card.lines.some(
          (l) => payload.lineIds.includes(l.salesOrderLineId) && l.remainingQty > 0.0001,
        );
        if (!hasOutstanding) {
          toast.error('All outstanding quantities must be dispatched first');
          return 'failed';
        }
        const lineIds = moveKind === 'po' && srcColumn === 'packing'
          ? mailroomLineIdsForPoDrag(payload.card, 'packing')
          : payload.lineIds;
        setDispatchPreset({ card: payload.card, lineIds });
        return 'confirmation';
      }

      if (destColumn === 'partial_dispatched') {
        const lineIds = moveKind === 'po' && srcColumn === 'packing'
          ? mailroomLineIdsForPoDrag(payload.card, 'packing')
          : payload.lineIds;
        setPartialPreset({ card: payload.card, lineIds });
        return 'confirmation';
      }

      try {
        if (destColumn === 'packing' && srcColumn === 'partial_dispatched') {
          const lineIds = moveKind === 'po'
            ? mailroomLineIdsForPoDrag(payload.card, 'partial_dispatched')
            : payload.lineIds;
          await patchLane.mutateAsync({ salesOrderLineIds: lineIds, lane: 'PACKAGING' });
          return 'completed';
        }

        if (destMeta?.laneApi) {
          const lineIds = moveKind === 'po'
            ? mailroomLineIdsForPoDrag(payload.card, srcColumn)
            : payload.lineIds;
          if (lineIds.length === 0) {
            toast.error('No lines to move');
            return 'failed';
          }
          await patchLane.mutateAsync({ salesOrderLineIds: lineIds, lane: destMeta.laneApi });
          return 'completed';
        }
        return 'failed';
      } catch (error) {
        toast.error(errorMessageFromUnknown(error, 'Could not update stage'));
        return 'failed';
      }
    },
    [patchLane],
  );

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      if (!result.destination || !boardData) return;
      const destCol = mailroomColumnForDroppable(result.destination.droppableId);
      const srcCol = mailroomColumnForDroppable(result.source.droppableId);
      if (!destCol || !srcCol) return;
      if (destCol.column === srcCol.column) return;

      const dnd = require('./PoMailroomBoardDnd.web') as typeof import('./PoMailroomBoardDnd.web');
      const { baseId } = dnd.parseCompositeDraggableId(result.draggableId);

      if (srcCol.column === 'po') {
        if (destCol.column !== 'to_be_dispatched') return;
        const inboundId = parseInboundDraggableId(baseId);
        if (inboundId) openIncomingReview(inboundId);
        return;
      }

      const payload = resolveDragPayload(baseId, srcCol.column);
      if (!payload) return;

      const dragKind = baseId.startsWith('line-') ? 'line' : 'po';
      applyMailroomMove(srcCol.column, destCol.column, payload, dragKind);
    },
    [boardData, resolveDragPayload, openIncomingReview, applyMailroomMove],
  );

  const mobileDragSource = mobileDrag?.sourceColumn;
  const mobileDropTargets = useMemo(() => {
    if (!mobileDragSource) return [] as MailroomColumnId[];
    const candidates: MailroomColumnId[] =
      mobileDragSource === 'to_be_dispatched' ? ['packing'] :
      mobileDragSource === 'packing' ? ['dispatched', 'partial_dispatched'] :
      mobileDragSource === 'partial_dispatched' ? ['packing'] : [];
    return candidates.filter((target) => mailroomDragTransitionAllowed(mobileDragSource, target));
  }, [mobileDragSource]);

  const targetPulse = React.useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (mobileDrag) {
      targetDockEntrance.setValue(48);
      Animated.spring(targetDockEntrance, { toValue: 0, speed: 22, bounciness: 0, useNativeDriver: true }).start(({ finished }) => {
        if (!finished) return;
        setMobileDockStates((current) => Object.fromEntries(mobileDropTargets.map((target) => [target, transitionWorkflowDockState(current[target], 'idle')])) as Partial<Record<MailroomColumnId, WorkflowDockState>>);
        // Each station reports its aperture bounds after its own layout. Do not overwrite them with the outer station bounds.
      });
    } else {
      targetDockEntrance.setValue(1);
    }
  }, [mobileDrag != null, targetDockEntrance, mobileDropTargets]);

  useEffect(() => {
    if (!mobileDrag) {
      targetPulse.stopAnimation();
      targetPulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(targetPulse, { toValue: 1, duration: 520, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(targetPulse, { toValue: 0, duration: 520, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [mobileDrag, targetPulse]);



  const mobileOperationLock = useRef(false);
  const mobilePendingDockTarget = useRef<MailroomColumnId | null>(null);
  const mobileUnmounted = useRef(false);
  useEffect(() => {
    mobileUnmounted.current = false;
    return () => {
    mobileUnmounted.current = true;
    poFlightX.stopAnimation();
    poFlightY.stopAnimation();
    poFlightScale.stopAnimation();
    poFlightOpacity.stopAnimation();
    mobileOperationLock.current = false;
    };
  }, [poFlightX, poFlightY, poFlightScale, poFlightOpacity]);
  const mobileTargetRefs = React.useRef(new Map<MailroomColumnId, View>());
  const [mobileTargetBounds, setMobileTargetBounds] = useState<
    Partial<Record<MailroomColumnId, { left: number; top: number; right: number; bottom: number }>>
  >({});
  const mobileIncomingTargetRef = React.useRef<View | null>(null);
  const [mobileIncomingTargetBounds, setMobileIncomingTargetBounds] = useState<{
    left: number; top: number; right: number; bottom: number;
  } | null>(null);

  useEffect(() => {
    if (!mobileDrag) {
      setMobileTargetBounds({});
      return;
    }
    setMobileDockStates((current) => Object.fromEntries(mobileDropTargets.map((target) => [target, transitionWorkflowDockState(current[target], 'entering')])) as Partial<Record<MailroomColumnId, WorkflowDockState>>);
  }, [mobileDrag?.sourceColumn, mobileDropTargets]);

  const measureMobileDockTarget = useCallback((target: MailroomColumnId, bounds: { left: number; top: number; right: number; bottom: number }) => {
    setMobileTargetBounds((current) => ({ ...current, [target]: bounds }));
  }, []);

  useEffect(() => {
    if (!mobileIncomingDrag) {
      setMobileIncomingTargetBounds(null);
      return;
    }
    const frame = requestAnimationFrame(() => {
      mobileIncomingTargetRef.current?.measureInWindow((left, top, width, height) => {
        setMobileIncomingTargetBounds({ left, top, right: left + width, bottom: top + height });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [mobileIncomingDrag]);

  const finishMobileDrag = useCallback((x: number, y: number, dragged: boolean) => {
    if (!mobileDrag || mobileOperationLock.current) return;
    const target = dragged ? mobileDropTargets.find((id) => {
      const bounds = mobileTargetBounds[id];
      return bounds && x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    }) : undefined;
    if (!target) { setMobileDrag(null); return; }
    const snapshot = mobileDrag;
    const lineIds = snapshot.line
      ? [snapshot.line.salesOrderLineId]
      : mailroomLineIdsForPoDrag(snapshot.card, snapshot.sourceColumn);
    const bounds = mobileTargetBounds[target];
    if (!bounds || lineIds.length === 0) { setMobileDrag(null); return; }

    mobileOperationLock.current = true;
    mobilePendingDockTarget.current = target;
    const destinationX = (bounds.left + bounds.right) / 2;
    const destinationY = (bounds.top + bounds.bottom) / 2;
    poFlightX.setValue(x - 104);
    poFlightY.setValue(y - 34);
    poFlightScale.setValue(1);
    poFlightOpacity.setValue(1);
    setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'receiving') }));
    setMobilePoFlight({ card: snapshot.card, target });
    let awaitingConfirmation = false;

    const runAnimation = (animations: Animated.CompositeAnimation[]) =>
      new Promise<boolean>((resolve) => {
        Animated.parallel(animations).start(({ finished }) => resolve(!!finished));
      });

    void (async () => {
      try {
        const arrived = await runAnimation([
          Animated.timing(poFlightX, { toValue: destinationX - 104, duration: 360, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
          Animated.timing(poFlightY, { toValue: destinationY - 34, duration: 360, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
        ]);
        if (!arrived || mobileUnmounted.current) throw new Error('PO docking animation was interrupted');

        setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'po-entering') }));
        const consumed = await runAnimation([
          Animated.timing(poFlightY, { toValue: destinationY - 18, duration: 210, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
          Animated.timing(poFlightScale, { toValue: 0.08, duration: 210, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
        ]);
        if (!consumed || mobileUnmounted.current) throw new Error('PO consumption animation was interrupted');

        setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'consuming') }));
        // Keep the PO visible as it is swallowed by the open aperture. Only
        // after the preview has collapsed do we close the receiving shutter.
        await runAnimation([Animated.delay(150)]);
        if (mobileUnmounted.current) throw new Error('PO docking was interrupted');
        setMobilePoFlight(null);
        setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'closing') }));
        await runAnimation([Animated.delay(260)]);
        if (mobileUnmounted.current) throw new Error('PO docking was interrupted');
        const result = await applyMailroomMove(
          snapshot.sourceColumn,
          target,
          { card: snapshot.card, lineIds },
          snapshot.line ? 'line' : 'po',
        );

        if (result === 'confirmation') {
          awaitingConfirmation = true;
          setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'closing') }));
          return;
        }
        mobilePendingDockTarget.current = null;
        setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], result === 'completed' ? 'accepted' : 'error') }));
        if (result === 'completed') {
          void qc.invalidateQueries({ queryKey: ['inbound-orders', 'mailroom-board'] });
        }
      } catch (error) {
        if (!mobileUnmounted.current) {
          setMobilePoFlight(null);
          setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'error') }));
          toast.error(errorMessageFromUnknown(error, 'Could not complete the workflow move'));
        }
        mobilePendingDockTarget.current = null;
      } finally {
        setMobileDrag(null);
        if (!awaitingConfirmation) {
          mobileOperationLock.current = false;
        }
      }
    })();
  }, [mobileDrag, mobileDropTargets, mobileTargetBounds, applyMailroomMove, poFlightX, poFlightY, poFlightScale, poFlightOpacity, qc]);

  const WebDnD =
    Platform.OS === 'web'
      ? (require('./PoMailroomBoardDnd.web') as typeof import('./PoMailroomBoardDnd.web'))
          .PoMailroomBoardWebDnD
      : null;

  const useWebDnD = Platform.OS === 'web' && WebDnD && !isPhone;
  const dndLayout: 'row' | 'column' | 'single' =
    isPhone && boardFlow !== 'free'
      ? 'single'
      : boardFlow === 'vertical'
        ? 'column'
        : 'row';

  const submitPartialReasons = useCallback(
    async (rows: PartialReasonRow[]) => {
      if (!partialPreset) return;
      const confirmationOwnsLock = mobilePendingDockTarget.current != null;
      if (mobileOperationLock.current && !confirmationOwnsLock) return;
      mobileOperationLock.current = true;
      try {
        await patchLane.mutateAsync({
          salesOrderLineIds: partialPreset.lineIds,
          lane: 'PARTIAL_DISPATCHED',
          partialReason: rows[0]
            ? {
                reasonCategory: rows[0].reasonCategory,
                explanation: rows[0].explanation.trim(),
                expectedResolutionAt: rows[0].expectedResolutionAt.trim() || null,
              }
            : undefined,
        });
        setPartialPreset(null);
        if (mobilePendingDockTarget.current) {
          const target = mobilePendingDockTarget.current;
          setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'accepted') }));
          mobilePendingDockTarget.current = null;
          mobileOperationLock.current = false;
        }
        toast.success('Moved to Partial Dispatched');
        await qc.invalidateQueries({ queryKey: ['inbound-orders', 'mailroom-board'] });
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not save reasons'));
        throw e;
      } finally {
        if (!mobilePendingDockTarget.current) mobileOperationLock.current = false;
      }
    },
    [partialPreset, patchLane, qc],
  );

  const emptyQueue = (
    <View className="p-4 items-center">
      <Text className="text-sm text-muted text-center mb-3">
        No open POs yet. Confirm customer POs in PO inbox; they appear here as Open POs for dispatch.
      </Text>
      <Button
        label="Open PO inbox"
        size="sm"
        variant="secondary"
        onPress={() => router.push('/inventory/inbound-orders' as never)}
      />
    </View>
  );

  const nativeColumnStats = (columnId: MailroomColumnId): MailroomColumnHeaderStats =>
    columnId === 'po'
      ? mailroomColumnHeaderStats(columnId, columnsRaw, needsReview)
      : mailroomColumnHeaderStats(columnId, columnsRaw, []);

  const renderIncomingColumn = (meta: (typeof MAILROOM_COLUMNS)[number], reorderIndex: number) => {
    const rows = needsReview;
    const mode = boardLayout.columnsForFlow[meta.column]?.mode ?? 'normal';
    const stats = nativeColumnStats('po');
    if (mode === 'collapsed') {
      return (
        <View
          key="incoming"
          className={`rounded-2xl border-2 overflow-hidden mb-3 min-w-[52px] ${meta.borderClass}`}
        >
          <MailroomCollapsedColumnRail
            title={meta.title}
            accentClass={meta.accentClass}
            headerClass={meta.headerClass}
            stats={stats}
            onExpandFromCollapsed={() => handleExpandFromCollapsed(meta.column)}
          />
        </View>
      );
    }
    const widthPx =
      boardFlow === 'free'
        ? mailroomColumnWidthForViewport(meta.column, boardLayout.columnsForFlow, viewportWidth, isPhone)
        : mailroomColumnWidthPx(meta.column, boardLayout.columnsForFlow);
    return (
      <View
        key="incoming"
        className={`rounded-2xl border-2 overflow-hidden mb-3 relative shrink-0 ${meta.borderClass} ${
          boardFlow === 'vertical' ? 'w-full' : ''
        }`}
        style={{
          width: isPhone ? phoneSectionWidth : boardFlow === 'vertical' ? '100%' : widthPx,
          minWidth: isPhone || boardFlow === 'vertical' ? undefined : 260,
          maxWidth: isPhone ? phoneSectionWidth : '100%',
          minHeight: isPhone ? phoneSectionMinHeight : undefined,
          flexShrink: 0,
        }}
      >
        {Platform.OS !== 'web' ? (
          <MailroomColumnResizeHandle
            columnId={meta.column}
            currentWidthPx={widthPx}
            onResize={boardLayout.setColumnWidth}
          />
        ) : null}
        <MailroomColumnHeader
          columnId={meta.column}
          title={meta.title}
          subtitle={meta.subtitle}
          headerClass={meta.headerClass}
          accentClass={meta.accentClass}
          stats={stats}
          mode={mode}
          onDownload={() => void downloadMailroomBoardCsv(apiBoardFilters as unknown as Record<string, unknown>, meta.column)}
          {...columnHeaderExtras(meta.column, reorderIndex)}
        />
        <ScrollView
          className="p-2"
          nestedScrollEnabled
          style={{ maxHeight: isPhone ? Math.max(360, phoneSectionMinHeight - 100) : mailroomColumnBodyHeightPx(meta.column, boardLayout.columnsForFlow), flexGrow: isPhone ? 1 : 0 }}
        >
          {rows.length === 0 ? (
            <Text className="text-[11px] text-muted text-center py-4 px-2">
              New customer POs appear here from WhatsApp, email, and uploads
            </Text>
          ) : (
            rows.map((row: MailroomIncomingRow) => (
              <PoMailroomIncomingCard
                key={row.id}
                row={row}
                onOpenReview={() => openIncomingReview(row.id)}
                onMobileDragStart={(x, y) => setMobileIncomingDrag({ id: row.id, x, y })}
                onMobileDragMove={(x, y) => setMobileIncomingDrag((current) => current ? { ...current, x, y } : current)}
                onMobileDragEnd={(x, y, dragged) => {
                  const b = mobileIncomingTargetBounds;
                  const shouldOpen = dragged && !!b && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
                  setMobileIncomingDrag(null);
                  if (shouldOpen) openIncomingReview(row.id);
                }}
              />
            ))
          )}
        </ScrollView>
        <MailroomColumnBodyResizeHandle
          columnId={meta.column}
          currentHeightPx={mailroomColumnBodyHeightPx(meta.column, boardLayout.columnsForFlow)}
          onResize={boardLayout.setColumnBodyHeight}
        />
      </View>
    );
  };

  const renderColumn = (
    columnId: MailroomColumnId,
    meta: (typeof MAILROOM_COLUMNS)[number],
    reorderIndex: number,
  ) => {
    if (columnId === 'po') return renderIncomingColumn(meta, reorderIndex);
    const cards = cardsForColumn(columnId, columns);
    const allowDrag = columnId !== 'dispatched';
    const mode = boardLayout.columnsForFlow[columnId]?.mode ?? 'normal';
    const stats = nativeColumnStats(columnId);
    if (mode === 'collapsed') {
      return (
        <View
          key={columnId}
          className={`rounded-2xl border-2 overflow-hidden mb-3 min-w-[52px] ${meta.borderClass}`}
        >
          <MailroomCollapsedColumnRail
            title={meta.title}
            accentClass={meta.accentClass}
            headerClass={meta.headerClass}
            stats={stats}
            onExpandFromCollapsed={() => handleExpandFromCollapsed(columnId)}
          />
        </View>
      );
    }
    const wide = mode === 'expanded';
    const widthPx =
      boardFlow === 'free'
        ? mailroomColumnWidthForViewport(columnId, boardLayout.columnsForFlow, viewportWidth, isPhone)
        : mailroomColumnWidthPx(columnId, boardLayout.columnsForFlow);
    return (
      <View
        key={columnId}
        className={`rounded-2xl border-2 overflow-hidden mb-3 relative shrink-0 ${meta.borderClass} ${
          boardFlow === 'vertical' ? 'w-full' : ''
        }`}
        style={{
          width: isPhone ? phoneSectionWidth : boardFlow === 'vertical' ? '100%' : widthPx,
          minWidth: isPhone || boardFlow === 'vertical' ? undefined : 260,
          maxWidth: isPhone ? phoneSectionWidth : '100%',
          minHeight: isPhone ? phoneSectionMinHeight : undefined,
          flexShrink: 0,
        }}
      >
        {Platform.OS !== 'web' ? (
          <MailroomColumnResizeHandle
            columnId={columnId}
            currentWidthPx={widthPx}
            onResize={boardLayout.setColumnWidth}
          />
        ) : null}
        <MailroomColumnHeader
          columnId={columnId}
          title={meta.title}
          subtitle={meta.subtitle}
          headerClass={meta.headerClass}
          accentClass={meta.accentClass}
          stats={stats}
          mode={mode}
          onDownload={() => void downloadMailroomBoardCsv(apiBoardFilters as unknown as Record<string, unknown>, columnId)}
          {...columnHeaderExtras(columnId, reorderIndex)}
        />
        <ScrollView
          className="p-2"
          nestedScrollEnabled
          style={{ maxHeight: isPhone ? Math.max(360, phoneSectionMinHeight - 100) : mailroomColumnBodyHeightPx(columnId, boardLayout.columnsForFlow), flexGrow: isPhone ? 1 : 0 }}
        >
          {cards.length === 0 ? (
            <Text className="text-[11px] text-muted text-center py-4 px-2">
              {columnId === 'dispatched' ? 'No dispatched POs yet' : 'Empty'}
            </Text>
          ) : (
            cards.map((card) => (
              <PoMailroomPoCard
                key={`${columnId}-${card.salesOrderId}`}
                card={card}
                wide={wide}
                expanded={expandedPoIds.has(card.salesOrderId)}
                onToggleExpand={() => togglePoExpanded(card.salesOrderId)}
                onOpenDetails={() => setDetailSalesOrderId(card.salesOrderId)}
                poDragHandle={
                  allowDrag && card.lines[0]?.mailroomLane !== 'DISPATCHED' ? (
                    <PoMailroomDragGrip
                      label={`Move PO ${poLabelFromCard(card)}`}
                      onDragStart={(x, y) => setMobileDrag({ sourceColumn: columnId, card, line: null, x, y })}
                      onDragMove={(x, y) => setMobileDrag((current) => current ? { ...current, x, y } : current)}
                      onDragEnd={(x, y, dragged) => finishMobileDrag(x, y, dragged)}
                    />
                  ) : undefined
                }
                renderLine={(line) => (
                  <PoMailroomLineRow
                    key={line.salesOrderLineId}
                    line={line}
                    nested
                    showDispatchedQty={columnId === 'dispatched'}
                  />
                )}
              />
            ))
          )}
        </ScrollView>
        <MailroomColumnBodyResizeHandle
          columnId={columnId}
          currentHeightPx={mailroomColumnBodyHeightPx(columnId, boardLayout.columnsForFlow)}
          onResize={boardLayout.setColumnBodyHeight}
        />
      </View>
    );
  };

  const hasConfirmedPo =
    columnsRaw.openPos.length > 0 ||
    columnsRaw.yetToDispatch.length > 0 ||
    (columnsRaw.partialDispatched?.length ?? 0) > 0 ||
    columnsRaw.dispatched.length > 0;

  const reviewStubRow = reviewInboundId
    ? needsReview.find((r) => r.id === reviewInboundId)
    : undefined;
  const reviewMessage =
    reviewDetail.data ?? (reviewStubRow ? mailroomIncomingStubMessage(reviewStubRow) : null);

  const resolvedNativeCanvasPositions = useMemo(() => {
    const order = visibleMailroomColumns.map((c) => c.column);
    const seed = defaultColumnPositionsForOrder(
      order,
      boardLayout.columnsForFlow,
      boardFlow === 'vertical' ? 'vertical' : 'horizontal',
    );
    return { ...seed, ...boardLayout.columnPositions };
  }, [visibleMailroomColumns, boardLayout.columnsForFlow, boardLayout.columnPositions, boardFlow]);

  const nativeColumnWidthOnBoard = useCallback(
    (id: MailroomColumnId) =>
      mailroomColumnWidthForViewport(id, boardLayout.columnsForFlow, viewportWidth, isPhone),
    [boardLayout.columnsForFlow, viewportWidth, isPhone],
  );

  const nativeFreeChildrenById = useMemo(() => {
    return Object.fromEntries(
      visibleMailroomColumns.map((col, i) => [col.column, renderColumn(col.column, col, i)]),
    ) as Record<MailroomColumnId, React.ReactNode>;
  }, [visibleMailroomColumns, columns, needsReview, expandedPoIds, boardLayout.columnsForFlow]);

  const nativeQueueSection = (
    <>
      {!hasConfirmedPo && !needsReview.length ? emptyQueue : null}
      {hasConfirmedPo || needsReview.length > 0 ? (
        boardFlow === 'free' && !isPhone ? (
          <View className="flex-1 min-h-[280px]">
            <MailroomFreeBoardCanvas
              columnIds={visibleMailroomColumns.map((c) => c.column)}
              positions={resolvedNativeCanvasPositions}
              widthForColumn={nativeColumnWidthOnBoard}
              heightEstimateForColumn={(id) =>
                mailroomColumnCanvasHeightEstimate(id, boardLayout.columnsForFlow)
              }
              onPositionCommit={boardLayout.setColumnPosition}
              childrenByColumnId={nativeFreeChildrenById}
            />
          </View>
        ) : boardFlow === 'vertical' ? (
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator
            className="flex-1 w-full"
            contentContainerStyle={{ gap: 12, paddingBottom: 12 }}
          >
            {visibleMailroomColumns.map((col, i) => (
              <View key={col.column} className="w-full overflow-hidden shrink-0">
                {renderColumn(col.column, col, i)}
              </View>
            ))}
          </ScrollView>
        ) : (
          <ScrollView
            horizontal={visibleMailroomColumns.length > 1}
            showsHorizontalScrollIndicator
            nestedScrollEnabled
            contentContainerStyle={{
              flexDirection: visibleMailroomColumns.length > 1 ? 'row' : 'column',
              gap: 8,
              alignItems: 'flex-start',
              paddingBottom: 8,
            }}
            className="flex-1"
          >
            {visibleMailroomColumns.map((col, i) => renderColumn(col.column, col, i))}
          </ScrollView>
        )
      ) : null}
    </>
  );

  const onDragEnd = useMemo(() => (Platform.OS === 'web' ? handleDragEnd : undefined), [handleDragEnd]);

  if (board.isLoading) {
    return <LoadingSkeleton className="mt-2 h-48 rounded-2xl" />;
  }

  if (board.isError) {
    let errMsg = errorMessageFromUnknown(board.error, 'Could not load mailroom board.');
    if (errMsg === 'Something went wrong') {
      errMsg =
        'Server could not load the mailroom board. Ask your admin to redeploy the latest Render API and run prisma migrate deploy on the enterprise database (PO mailroom migrations).';
    }
    return (
      <View className="rounded-2xl border border-danger/30 bg-danger/5 p-4">
        <Text className="text-sm font-semibold text-danger">Mailroom unavailable</Text>
        <Text className="text-xs text-muted mt-1">{errMsg}</Text>
        <View className="flex-row flex-wrap gap-2 mt-3">
          <Button label="Retry" size="sm" variant="accent" onPress={() => void board.refetch()} />
          <Button
            label="PO inbox"
            size="sm"
            variant="secondary"
            onPress={() => router.push('/inventory/inbound-orders' as never)}
          />
        </View>
      </View>
    );
  }

  const stickyToolbarStyle =
    Platform.OS === 'web'
      ? ({ position: 'sticky' as const, top: 0, zIndex: 30, backgroundColor: 'var(--surface, #f8fafc)' } as object)
      : undefined;

  const webPageGrow = Platform.OS === 'web';

  return (
    <View className={webPageGrow ? 'w-full' : 'flex-1 min-h-0 flex flex-col'}>
      <View className="shrink-0 bg-surface pb-2" style={stickyToolbarStyle}>
      <MailroomBoardFilterBar
        value={boardFilters}
        onChange={setBoardFilters}
        onClear={() => setBoardFilters(DEFAULT_MAILROOM_BOARD_FILTERS)}
        resultCount={{ shown: filteredPoCardCount, total: totalPoCardCount }}
        customerOptions={boardData?.filterOptions?.customers ?? []}
        onResetLayout={boardLayout.resetLayout}
        boardFlow={boardFlow}
        onBoardFlowChange={(next) =>
          boardLayout.setBoardFlow(next, next === 'free' && isPhone ? 'vertical' : 'auto')
        }
        showLayoutToggle={!isPhone}
      />
      </View>
      <View
        {...(isPhone ? mobileStagePan.panHandlers : {})}
        className={webPageGrow ? 'min-h-[420px] w-full' : 'flex-1 min-h-0 min-h-[320px]'}
      >
      {useWebDnD ? (
        <WebDnD
          board={columns}
          needsReview={needsReview}
          onReviewPo={openIncomingReview}
          onDragEnd={onDragEnd!}
          emptyQueue={emptyQueue}
          layout={dndLayout}
          onRefresh={refreshBoard}
          visibleColumns={visibleMailroomColumns}
          gridTemplateColumns={
            dndLayout === 'row' && boardFlow !== 'free' ? gridTemplateColumns : undefined
          }
          horizontalBoardMinWidthPx={
            dndLayout === 'row' && boardFlow === 'horizontal' ? horizontalBoardMinWidthPx : undefined
          }
          boardFlow={boardFlow}
          columnPositions={boardLayout.columnPositions}
          onColumnPositionChange={boardLayout.setColumnPosition}
          boardLayoutColumns={boardLayout.columnsForFlow}
          onColumnReorder={handleColumnReorder}
          onOpenColumnReorder={setColumnReorderId}
          onToggleExpandedWidth={handleToggleExpandedWidth}
          onCollapseToRail={handleCollapseToRail}
          onExpandFromCollapsed={handleExpandFromCollapsed}
          onColumnResize={boardLayout.setColumnWidth}
          onColumnBodyResize={boardLayout.setColumnBodyHeight}
          onOpenPoDetail={setDetailSalesOrderId}
          onDownloadColumn={(columnId) =>
            void downloadMailroomBoardCsv(apiBoardFilters as unknown as Record<string, unknown>, columnId)
          }
        />
      ) : (
        nativeQueueSection
      )}
      </View>

      {isDesktop ? (
        <View className="shrink-0 pt-2 pb-1">
          <DashboardSummary summary={summary} />
        </View>
      ) : null}

      {isPhone && mobileIncomingDrag ? (
        <View
          pointerEvents="none"
          className="absolute left-0 right-0 z-50 h-[190px] bg-slate-950/10 items-center justify-end pb-7"
          style={Platform.OS === 'web' ? ({ position: 'fixed', bottom: 88, height: 150, zIndex: 9999 } as object) : { bottom: 0 }}
        >
          <View ref={(node) => { mobileIncomingTargetRef.current = node; }} className="w-[76px] h-[76px] rounded-full border-2 border-sky-500 bg-white items-center justify-center" style={{ shadowColor: '#0f172a', shadowOpacity: 0.2, shadowRadius: 14, elevation: 9 }}>
            <View className="absolute w-[66px] h-[66px] rounded-full border border-sky-400 opacity-40" />
            <Ionicons name="clipboard-outline" size={31} color="#0284c7" />
          </View>
        </View>
      ) : null}

      {isPhone && Platform.OS === 'web' && mobileDrag && mobileDropTargets.length > 0 ? (
        <Animated.View pointerEvents="none" className="absolute z-[9999]"
          style={[Platform.OS === 'web' ? ({ position: 'fixed', left: 0, right: 0, bottom: 88 + safeAreaInsets.bottom, zIndex: 9999 } as object) : { left: 0, right: 0, bottom: safeAreaInsets.bottom }, { transform: [{ translateY: targetDockEntrance }] }]}>
          <View className="w-full rounded-t-[24px] border-t border-white/70 bg-white/65 px-3 pt-3 pb-4"
            style={{ shadowColor: '#0f172a', shadowOpacity: 0.2, shadowRadius: 22, shadowOffset: { width: 0, height: -6 }, elevation: 22, ...(Platform.OS === 'web' ? { backdropFilter: 'blur(22px) saturate(180%)', WebkitBackdropFilter: 'blur(22px) saturate(180%)', backgroundColor: 'rgba(255,255,255,0.72)' } : { backgroundColor: 'rgba(248,250,252,0.94)' }) }}>
            <View className="flex-row items-center justify-between px-1 mb-3">
              <View><Text className="text-[12px] font-bold text-slate-900">Workflow destinations</Text><Text className="text-[10px] text-slate-500">Guide the PO into the next stage</Text></View>
              <View className="rounded-full bg-white border border-slate-200 px-2.5 py-1"><Text className="text-[8px] font-bold tracking-wide text-slate-500">DOCK TO MOVE</Text></View>
            </View>
            <View className="flex-row gap-2">
              {mobileDropTargets.map((target) => {
                const label = target === 'packing' ? 'Packing' : target === 'dispatched' ? 'Dispatched' : 'Partial dispatch';
                const description = target === 'packing' ? 'Prepare shipment' : target === 'dispatched' ? 'Complete shipment' : 'Record balance';
                const tone = target === 'packing' ? '#5145cd' : target === 'dispatched' ? '#087f5b' : '#b66a08';
                const bounds = mobileTargetBounds[target];
                const active = !!bounds && mobileDrag.x >= bounds.left && mobileDrag.x <= bounds.right && mobileDrag.y >= bounds.top && mobileDrag.y <= bounds.bottom;
                const storedState = mobileDockStates[target];
                const state = active && (!storedState || storedState === 'idle') ? 'receiving' : storedState ?? 'idle';
                return <WorkflowDockingStation key={target} destination={target} label={label} description={description} tone={tone}
                  active={active || state === 'receiving' || state === 'consuming'} state={state}
                  onMeasured={(nextBounds) => measureMobileDockTarget(target, nextBounds)}
                  onRef={(node) => { if (node) mobileTargetRefs.current.set(target, node); else mobileTargetRefs.current.delete(target); }} />;
              })}
            </View>
          </View>
        </Animated.View>
      ) : null}

      {isPhone && Platform.OS === 'web' && mobileDrag && !mobilePoFlight ? (
        <View pointerEvents="none" className="absolute left-0 top-0 rounded-xl border-2 border-sky-400 bg-white px-3 py-2 flex-row items-center gap-2"
          style={{ position: 'fixed', zIndex: 10003, width: 208, transform: [{ translateX: mobileDrag.x - 104 }, { translateY: mobileDrag.y - 34 }], boxShadow: '0 10px 28px rgba(2, 32, 56, 0.28)' } as object}>
          <View className="w-8 h-8 rounded-lg bg-sky-50 items-center justify-center"><Ionicons name="document-text" size={18} color="#0369a1" /></View>
          <View className="flex-1 min-w-0">
            <Text className="text-[9px] font-semibold tracking-wide text-sky-700">MOVING PURCHASE ORDER</Text>
            <Text className="text-[12px] font-bold text-slate-900" numberOfLines={1}>{mobileDrag.card.externalPoNumber || mobileDrag.card.soNumber}</Text>
            <Text className="text-[9px] text-slate-500" numberOfLines={1}>{mobileDrag.card.customerName}</Text>
          </View>
        </View>
      ) : null}

      {isPhone && Platform.OS === 'web' && mobilePoFlight ? (
        <Animated.View
          pointerEvents="none"
          className="absolute left-0 top-0 z-[10001] rounded-xl border border-sky-300 bg-white px-3 py-2 flex-row items-center gap-2"
          style={[
            Platform.OS === 'web' ? ({ position: 'fixed', zIndex: 10002 } as object) : { zIndex: 30, elevation: 30 },
            {
              width: 208,
              transform: [{ translateX: poFlightX }, { translateY: poFlightY }, { scale: poFlightScale }],
              opacity: poFlightOpacity,
              shadowColor: '#0f172a',
              shadowOpacity: 0.24,
              shadowRadius: 12,
            },
          ]}
        >
          <View className="w-8 h-8 rounded-lg bg-sky-50 items-center justify-center">
            <Ionicons name="document-text-outline" size={18} color="#0369a1" />
          </View>
          <View className="flex-1">
            <Text className="text-[9px] font-semibold tracking-wide text-slate-500">PURCHASE ORDER · {mobilePoFlight.card.lineCount} LINES</Text>
            <Text className="text-[12px] font-bold text-slate-900" numberOfLines={1}>{mobilePoFlight.card.externalPoNumber || mobilePoFlight.card.soNumber}</Text>
            <Text className="text-[9px] text-slate-500" numberOfLines={1}>{mobilePoFlight.card.customerName}</Text>
          </View>
        </Animated.View>
      ) : null}



      {/* Native drag UI lives in a transparent window-level modal so its
          measureInWindow targets and PanResponder page coordinates share the
          same coordinate space, independent of parent scroll/overflow. */}
      {Platform.OS !== 'web' ? (
        <Modal
          transparent
          visible={isPhone && (mobileDrag != null || mobilePoFlight != null)}
          animationType="none"
          statusBarTranslucent
          {...(Platform.OS === 'android' ? { navigationBarTranslucent: true } : {})}
          onRequestClose={() => {
            if (mobileOperationLock.current) return;
            setMobileDrag(null);
            setMobilePoFlight(null);
          }}
        >
          <View pointerEvents="box-none" style={{ flex: 1 }}>
            {isPhone && mobileDrag && mobileDropTargets.length > 0 ? (
              <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, bottom: safeAreaInsets.bottom, zIndex: 20 }, { transform: [{ translateY: targetDockEntrance }] }]}>
                <View className="w-full rounded-t-[24px] border-t border-white/70 bg-white/65 px-3 pt-3 pb-4"
                  style={{ shadowColor: '#0f172a', shadowOpacity: 0.2, shadowRadius: 22, shadowOffset: { width: 0, height: -6 }, elevation: 22 }}>
                  <View className="flex-row items-center justify-between px-1 mb-3">
                    <View><Text className="text-[12px] font-bold text-slate-900">Workflow destinations</Text><Text className="text-[10px] text-slate-500">Guide the PO into the next stage</Text></View>
                    <View className="rounded-full bg-white border border-slate-200 px-2.5 py-1"><Text className="text-[8px] font-bold tracking-wide text-slate-500">DOCK TO MOVE</Text></View>
                  </View>
                  <View className="flex-row gap-2">
                    {mobileDropTargets.map((target) => {
                      const label = target === 'packing' ? 'Packing' : target === 'dispatched' ? 'Dispatched' : 'Partial dispatch';
                      const description = target === 'packing' ? 'Prepare shipment' : target === 'dispatched' ? 'Complete shipment' : 'Record balance';
                      const tone = target === 'packing' ? '#5145cd' : target === 'dispatched' ? '#087f5b' : '#b66a08';
                      const bounds = mobileTargetBounds[target];
                      const active = !!bounds && mobileDrag.x >= bounds.left && mobileDrag.x <= bounds.right && mobileDrag.y >= bounds.top && mobileDrag.y <= bounds.bottom;
                      const storedState = mobileDockStates[target];
                      const state = active && (!storedState || storedState === 'idle') ? 'receiving' : storedState ?? 'idle';
                      return <WorkflowDockingStation key={target} destination={target} label={label} description={description} tone={tone}
                        active={active || state === 'receiving' || state === 'consuming'} state={state}
                        onMeasured={(nextBounds) => measureMobileDockTarget(target, nextBounds)}
                        onRef={(node) => { if (node) mobileTargetRefs.current.set(target, node); else mobileTargetRefs.current.delete(target); }} />;
                    })}
                  </View>
                </View>
              </Animated.View>
            ) : null}
            {isPhone && mobilePoFlight ? (
              <Animated.View pointerEvents="none" className="absolute left-0 top-0 rounded-xl border border-sky-300 bg-white px-3 py-2 flex-row items-center gap-2"
                style={[{ position: 'absolute', zIndex: 10, elevation: 10, width: 208 },
                  { transform: [{ translateX: poFlightX }, { translateY: poFlightY }, { scale: poFlightScale }], opacity: poFlightOpacity,
                    shadowColor: '#0f172a', shadowOpacity: 0.24, shadowRadius: 12 }]}>
                <View className="w-8 h-8 rounded-lg bg-sky-50 items-center justify-center">
                  <Ionicons name="document-text-outline" size={18} color="#0369a1" />
                </View>
                <View className="flex-1">
                  <Text className="text-[9px] font-semibold tracking-wide text-slate-500">PURCHASE ORDER · {mobilePoFlight.card.lineCount} LINES</Text>
                  <Text className="text-[12px] font-bold text-slate-900" numberOfLines={1}>{mobilePoFlight.card.externalPoNumber || mobilePoFlight.card.soNumber}</Text>
                  <Text className="text-[9px] text-slate-500" numberOfLines={1}>{mobilePoFlight.card.customerName}</Text>
                </View>
              </Animated.View>
            ) : null}
          </View>
        </Modal>
      ) : null}


      <MailroomDispatchConfirmModal
        visible={dispatchPreset != null}
        preset={dispatchPreset}
        onClose={() => {
          setDispatchPreset(null);
          const target = mobilePendingDockTarget.current;
          if (target) {
            setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'idle') }));
            mobilePendingDockTarget.current = null;
            mobileOperationLock.current = false;
          }
        }}
        onSuccess={() => {
          setDispatchPreset(null);
          const target = mobilePendingDockTarget.current;
          if (target) {
            setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'accepted') }));
            mobilePendingDockTarget.current = null;
            mobileOperationLock.current = false;
          }
          void qc.invalidateQueries({ queryKey: ['inbound-orders', 'mailroom-board'] });
        }}
      />



      <MailroomPartialReasonModal
        visible={partialPreset != null}
        lines={
          partialPreset
            ? partialPreset.card.lines.filter((l) => partialPreset.lineIds.includes(l.salesOrderLineId))
            : []
        }
        busy={patchLane.isPending}
        onClose={() => {
          setPartialPreset(null);
          const target = mobilePendingDockTarget.current;
          if (target) {
            setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'idle') }));
            mobilePendingDockTarget.current = null;
            mobileOperationLock.current = false;
          }
        }}
        onSubmit={submitPartialReasons}
      />

      <MailroomPoDetailDrawer
        salesOrderId={detailSalesOrderId}
        onClose={() => setDetailSalesOrderId(null)}
        {...(Platform.OS === 'web' ? { fullScreen: isPhone } : {})}
      />

      <MailroomColumnReorderSheet
        visible={columnReorderId != null}
        columnId={columnReorderId}
        orderedColumnIds={boardLayout.orderedColumnIds}
        onClose={() => setColumnReorderId(null)}
        onMoveBefore={handleMoveColumnBefore}
        onMoveBelow={handleMoveColumnBelow}
        onMoveToEnd={handleMoveColumnToEnd}
      />

      <InboundOrderReviewModal
        message={reviewInboundId ? reviewMessage : null}
        onClose={() => setReviewInboundId(null)}
        onAccepted={(_salesOrderId, soNumber) => {
          setReviewInboundId(null);
          toast.success(soNumber ? `Sales order ${soNumber} confirmed` : 'Sales order confirmed');
        }}
        onRejected={() => {
          setReviewInboundId(null);
          toast.success('PO ignored');
        }}
        onDelete={
          reviewInboundId
            ? () => {
                void confirmThenRun(
                  'Delete customer PO?',
                  'This removes the PO from the inbox and deletes the linked draft sales order.',
                  async () => {
                    await deleteInbound.mutateAsync(reviewInboundId);
                    setReviewInboundId(null);
                    toast.success('Customer PO deleted');
                  },
                );
              }
            : undefined
        }
      />
    </View>
  );
}