/**
 * Enterprise IM — PO mailroom kanban (open → packaging → dispatched).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, Platform, Pressable, PanResponder, Animated, Easing, Dimensions, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import type { DropResult } from '@hello-pangea/dnd';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Button, LoadingSkeleton, toast } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useMailroomBoard,
  usePatchMailroomLane,
  usePatchMailroomPartialReason,
  prefetchMailroomBoardRefresh,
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
  mailroomPoCardWithAllLines,
  mailroomColumnForDroppable,
  parseInboundDraggableId,
  type MailroomColumnId,
} from '@/components/inventory/mailroom-queue-lanes';
import { mailroomDispatchMovePreset } from '@/components/inventory/mailroom-po-workflow';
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
  type MailroomDispatchSuccess,
} from '@/components/inventory/MailroomDispatchConfirmModal';
import {
  MailroomPartialReasonModal,
  type PartialReasonRow,
} from '@/components/inventory/MailroomPartialReasonModal';
import { MailroomPoDetailDrawer } from '@/components/inventory/MailroomPoDetailDrawer';
import { MailroomPoLinesSheet } from '@/components/inventory/MailroomPoLinesSheet';
import { MailroomDispatchStockSheet } from '@/components/inventory/MailroomDispatchStockSheet';
import { MailroomColumnReorderSheet } from '@/components/inventory/MailroomColumnReorderSheet';
import { MailroomColumnResizeHandle } from '@/components/inventory/MailroomColumnResizeHandle';
import { mailroomDragTransitionAllowed } from '@/components/inventory/mailroom-queue-lanes';
import { mailroomLineIdsForPoDrag } from '@/components/inventory/mailroom-line-ids';
import {
  defaultMailroomBoardFilters,
  MailroomBoardFilterBar,
  isMailroomBoardFiltered,
  mailroomBoardFiltersToApi,
  type MailroomBoardFilterState,
} from '@/components/inventory/MailroomBoardFilterBar';
import { errorMessageFromUnknown } from '@/utils/validation-errors';
import {
  inventorySearchHint,
  useInventoryServerSearch,
} from '@/hooks/useInventoryServerSearch';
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
import { downloadMailroomBoardCsv, downloadMailroomBoardXlsx } from '@/services/report-download';
import {
  mailroomColumnHeaderStats,
  type MailroomColumnHeaderStats,
} from '@/components/inventory/mailroom-column-stats';
import {
  MailroomColumnHeader,
  MailroomCollapsedColumnRail,
} from '@/components/inventory/MailroomColumnHeader';
import { WorkflowDockingStation } from '@/components/inventory/WorkflowDockingStation';
import { MailroomWorkflowFloatingDock } from '@/components/inventory/MailroomWorkflowFloatingDock';
import { MailroomWorkflowGlassOverlay } from '@/components/inventory/MailroomWorkflowGlassOverlay';
import {
  MailroomIncomingDragPreview,
  MailroomPoDragPreview,
  MailroomPoGlassChip,
} from '@/components/inventory/MailroomPoDragPreview';
import {
  deriveDockStationState,
  mailroomDockStationCopy,
  mailroomIncomingReviewDockCopy,
} from '@/components/inventory/mailroom-dock-ui';
import {
  mailroomRouteStageSelection,
  mailroomStageAfterTransition,
} from '@/components/inventory/mailroom-mobile-stage-focus';
import { transitionWorkflowDockState, type WorkflowDockState } from '@/components/inventory/workflow-dock-state';
import { portalMailroomMobileWorkflow } from '@/components/inventory/mailroom-mobile-workflow-portal';
import { MailroomWorkflowBusyOverlay } from '@/components/inventory/MailroomWorkflowBusyOverlay';
import { useFleetVehicles } from '@/services/fleet.queries';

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

const EMPTY_MAILROOM_COLUMNS: Pick<
  MailroomBoard,
  'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'
> = {
  openPos: [],
  yetToDispatch: [],
  partialDispatched: [],
  dispatched: [],
};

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
        <SummaryCard label="Outstanding items" value={summary.partialDispatchedCount ?? 0} />
        <SummaryCard label="Overdue Items" value={summary.overduePartialItems ?? 0} tone="danger" />
      </ScrollView>
    </View>
  );
}

const MAILROOM_STAGE_PARAMS = ['po', 'to_be_dispatched', 'packing', 'partial_dispatched', 'dispatched'] as const;

export function PoMailroomBoard() {
  const router = useRouter();
  const safeAreaInsets = useSafeAreaInsets();
  const { isPhone, isDesktop, width: viewportWidth } = useViewport();
  /** Phone + tablet web: one stage card at a time with chip nav (not desktop DnD grid). */
  const mailroomCompactStages = isPhone || (Platform.OS === 'web' && !isDesktop);
  /** Frosted overlay, glass chips, hinged bins — all compact mailroom widths (not only <768). */
  const showMobileWorkflowUi = mailroomCompactStages;
  const phoneSectionWidth = Math.max(280, viewportWidth - 32);
  const phoneSectionMinHeight = Dimensions.get('window').height * 0.6;
  const { stage: stageParam } = useLocalSearchParams<{ stage?: string }>();
  const [boardFilters, setBoardFilters] = useState<MailroomBoardFilterState>(() =>
    defaultMailroomBoardFilters(mailroomCompactStages),
  );

  const {
    apiSearchQuery,
    isSearchBelowMin,
    isSearchReloading,
  } = useInventoryServerSearch(boardFilters.q);
  const apiBoardFilters = useMemo(
    () => mailroomBoardFiltersToApi(boardFilters, apiSearchQuery),
    [boardFilters, apiSearchQuery],
  );
  const board = useMailroomBoard(true, apiBoardFilters, !isSearchReloading);
  /** Warm fleet list so dispatch confirm modal opens with vehicles ready. */
  useFleetVehicles(true);
  const boardLayout = useMailroomBoardLayout();
  const patchLane = usePatchMailroomLane();
  const qc = useQueryClient();
  const pendingMailroomMoveSource = useRef<MailroomColumnId | null>(null);
  const workflowOperationLock = useRef(false);
  const [workflowScreenBusy, setWorkflowScreenBusy] = useState(false);
  const [expandedPoIds, setExpandedPoIds] = useState<Set<string>>(() => new Set());
  const [dispatchPreset, setDispatchPreset] = useState<MailroomDispatchPreset | null>(null);
  const [dispatchModalKey, setDispatchModalKey] = useState(0);
  const patchPartialReason = usePatchMailroomPartialReason();
  const [editHoldLines, setEditHoldLines] = useState<MailroomBoardLine[] | null>(null);
  const [partialPreset, setPartialPreset] = useState<{
    card: MailroomPoCard;
    lineIds: string[];
  } | null>(null);
  const [partialModalKey, setPartialModalKey] = useState(0);
  const partialReasonLines = useMemo(
    () =>
      partialPreset
        ? partialPreset.card.lines.filter((l) => partialPreset.lineIds.includes(l.salesOrderLineId))
        : [],
    [partialPreset],
  );
  const [detailSalesOrderId, setDetailSalesOrderId] = useState<string | null>(null);
  const [mailroomPoInspect, setMailroomPoInspect] = useState<{
    card: MailroomPoCard;
    columnId: MailroomColumnId;
  } | null>(null);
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
  const [mobileIncomingDockState, setMobileIncomingDockState] = useState<WorkflowDockState>('hidden');
  const [reviewInboundId, setReviewInboundId] = useState<string | null>(null);
  const [dispatchStockOpen, setDispatchStockOpen] = useState(false);
  const [columnReorderId, setColumnReorderId] = useState<MailroomColumnId | null>(null);
  const deleteInbound = useDeleteInboundOrder();
  const reviewDetail = useInboundOrder(reviewInboundId);

  const boardData = board.data;
  const needsReview: MailroomIncomingRow[] = boardData?.needsReview ?? [];
  const summary = boardData?.summary;

  const columnsRaw = boardData
    ? {
        ...boardData,
        partialDispatched: boardData.partialDispatched ?? EMPTY_MAILROOM_COLUMNS.partialDispatched,
      }
    : { ...EMPTY_MAILROOM_COLUMNS, needsReview: [], summary: undefined };

  const columns = columnsRaw;

  const orderedColumnMetas = useMemo(() => {
    const byId = new Map(MAILROOM_COLUMNS.map((c) => [c.column, c]));
    return boardLayout.orderedColumnIds
      .map((id) => byId.get(id))
      .filter((c): c is (typeof MAILROOM_COLUMNS)[number] => Boolean(c));
  }, [boardLayout.orderedColumnIds]);

  const [mobileStage, setMobileStage] = useState<MailroomColumnId>('po');

  useEffect(() => {
    const raw = typeof stageParam === 'string' ? stageParam : null;
    if (!raw) return;
    if (!(MAILROOM_STAGE_PARAMS as readonly string[]).includes(raw)) return;
    const stage = raw as MailroomColumnId;
    const { mobileStage: nextMobileStage, boardFilterStage } = mailroomRouteStageSelection(
      stage,
      mailroomCompactStages,
    );
    setMobileStage(nextMobileStage);
    setBoardFilters((prev) =>
      prev.stage === boardFilterStage ? prev : { ...prev, stage: boardFilterStage },
    );
  }, [stageParam, mailroomCompactStages]);

  useEffect(() => {
    if (boardFilters.stage !== 'all') {
      setMobileStage(boardFilters.stage);
      return;
    }
    if (mailroomCompactStages) {
      setMobileStage('po');
      return;
    }
    setMobileStage((prev) => {
      if (orderedColumnMetas.some((c) => c.column === prev)) return prev;
      return orderedColumnMetas[0]?.column ?? 'po';
    });
  }, [boardFilters.stage, orderedColumnMetas, mailroomCompactStages]);
  const visibleMailroomColumns = useMemo(() => {
    let cols = orderedColumnMetas;
    if (boardFilters.stage !== 'all') {
      cols = cols.filter((c) => c.column === boardFilters.stage);
    }
    // Compact mailroom: one full-width stage card; saved desktop layout ignored.
    if (mailroomCompactStages) {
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
  }, [orderedColumnMetas, boardFilters.stage, boardLayout.boardFlow, mailroomCompactStages, isDesktop, mobileStage]);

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

  const autoExpandPoKey = useMemo(() => {
    const ids: string[] = [];
    for (const c of columns.openPos) ids.push(c.salesOrderId);
    if (ids.length === 0) {
      const first = columns.yetToDispatch[0]?.salesOrderId ?? columns.dispatched[0]?.salesOrderId;
      if (first) ids.push(first);
    }
    return ids.join('\0');
  }, [columns.openPos, columns.yetToDispatch, columns.dispatched]);

  useEffect(() => {
    if (!autoExpandPoKey) return;
    const ids = autoExpandPoKey.split('\0').filter(Boolean);
    setExpandedPoIds((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of ids) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [autoExpandPoKey]);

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
      const dispatchMove = mailroomDispatchMovePreset(boardData, payload, srcColumn, moveKind);
      const dispatchCard = dispatchMove.card;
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
        pendingMailroomMoveSource.current = srcColumn;
        mobilePendingDockTarget.current = destColumn;
        setDispatchModalKey((k) => k + 1);
        setDispatchPreset({ card: dispatchCard, lineIds: dispatchMove.lineIds });
        return 'confirmation';
      }

      if (destColumn === 'partial_dispatched') {
        const lineIds = moveKind === 'po' ? dispatchMove.lineIds : payload.lineIds;
        if (lineIds.length === 0) {
          toast.error('No lines to move');
          return 'failed';
        }
        pendingMailroomMoveSource.current = srcColumn;
        mobilePendingDockTarget.current = destColumn;
        setPartialModalKey((k) => k + 1);
        setPartialPreset({ card: dispatchCard, lineIds });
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
    [patchLane, boardData],
  );

  const focusMobileStage = useCallback(
    (stage: MailroomColumnId) => {
      if (!mailroomCompactStages) return;
      setMobileStage(stage);
      if (boardFilters.stage !== 'all' && boardFilters.stage !== stage) {
        setBoardFilters((prev) => ({ ...prev, stage }));
      }
    },
    [mailroomCompactStages, boardFilters.stage],
  );

  const awaitMailroomBoardRefresh = useCallback(() => {
    return prefetchMailroomBoardRefresh(qc, apiBoardFilters);
  }, [qc, apiBoardFilters]);

  const openMailroomPoDetail = useCallback(
    (salesOrderId: string) => {
      if (
        workflowScreenBusy ||
        workflowOperationLock.current ||
        patchLane.isPending ||
        dispatchPreset ||
        partialPreset
      ) {
        return;
      }
      setDetailSalesOrderId(salesOrderId);
    },
    [workflowScreenBusy, patchLane.isPending, dispatchPreset, partialPreset],
  );

  const dismissMailroomConfirmation = useCallback(() => {
    const target = mobilePendingDockTarget.current;
    mobilePendingDockTarget.current = null;
    pendingMailroomMoveSource.current = null;
    workflowOperationLock.current = false;
    setMobileDrag(null);
    setMobilePoFlight(null);
    if (target) {
      setMobileDockStates((current) => ({
        ...current,
        [target]: transitionWorkflowDockState(current[target], 'idle'),
      }));
    }
  }, []);

  const afterLaneMoveCompleted = useCallback(
    async (
      srcColumn: MailroomColumnId,
      destColumn: MailroomColumnId,
      opts?: { dispatchHadPartialBalance?: boolean },
    ) => {
      focusMobileStage(
        mailroomStageAfterTransition(srcColumn, destColumn, {
          dispatchHadPartialBalance: opts?.dispatchHadPartialBalance,
        }),
      );
      await awaitMailroomBoardRefresh();
    },
    [awaitMailroomBoardRefresh, focusMobileStage],
  );

  const handleDispatchConfirmSuccess = useCallback(
    async (result?: MailroomDispatchSuccess) => {
      setWorkflowScreenBusy(true);
      const src = pendingMailroomMoveSource.current ?? 'packing';
      const target = mobilePendingDockTarget.current;
      try {
        if (target) {
          setMobileDockStates((current) => ({
            ...current,
            [target]: transitionWorkflowDockState(current[target], 'accepted'),
          }));
        }
        dismissMailroomConfirmation();
        await afterLaneMoveCompleted(src, 'dispatched', {
          dispatchHadPartialBalance: result?.dispatchHadPartialBalance,
        });
        if (result?.dispatchHadPartialBalance) {
          toast.info('Shipped qty is in Dispatched');
        }
      } finally {
        setWorkflowScreenBusy(false);
      }
    },
    [afterLaneMoveCompleted, dismissMailroomConfirmation],
  );

  const beginMailroomScreenTransition = useCallback(() => {
    setDetailSalesOrderId(null);
    setMailroomPoInspect(null);
    workflowOperationLock.current = true;
    setWorkflowScreenBusy(true);
  }, []);

  const endMailroomScreenTransition = useCallback(
    async (opts?: {
      src?: MailroomColumnId;
      dest?: MailroomColumnId;
      dispatchHadPartialBalance?: boolean;
    }) => {
      try {
        if (opts?.src && opts?.dest) {
          await afterLaneMoveCompleted(opts.src, opts.dest, {
            dispatchHadPartialBalance: opts.dispatchHadPartialBalance,
          });
        } else {
          await awaitMailroomBoardRefresh();
        }
      } finally {
        workflowOperationLock.current = false;
        setWorkflowScreenBusy(false);
      }
    },
    [afterLaneMoveCompleted, awaitMailroomBoardRefresh],
  );

  const handleInboundMailroomWorkflowTransition = useCallback(
    (
      phase: 'start' | 'end',
      context: 'accept' | 'reject',
      opts?: { succeeded?: boolean },
    ) => {
      if (phase === 'start') {
        setReviewInboundId(null);
        beginMailroomScreenTransition();
        return;
      }
      void endMailroomScreenTransition(
        context === 'accept' && opts?.succeeded !== false
          ? { src: 'po', dest: 'to_be_dispatched' }
          : undefined,
      );
    },
    [beginMailroomScreenTransition, endMailroomScreenTransition],
  );

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      if (!result.destination || !boardData) return;
      if (workflowOperationLock.current || patchLane.isPending || dispatchPreset || partialPreset) return;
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
      void (async () => {
        if (workflowOperationLock.current) return;
        workflowOperationLock.current = true;
        setDetailSalesOrderId(null);
        setMailroomPoInspect(null);
        setWorkflowScreenBusy(true);
        let awaitingModal = false;
        try {
          const moveResult = await applyMailroomMove(
            srcCol.column,
            destCol.column,
            payload,
            dragKind,
          );
          if (moveResult === 'confirmation') {
            awaitingModal = true;
            setWorkflowScreenBusy(false);
            return;
          }
          if (moveResult === 'completed') {
            await afterLaneMoveCompleted(srcCol.column, destCol.column);
          }
        } catch {
          toast.error('Could not update mailroom stage');
        } finally {
          if (!awaitingModal) {
            workflowOperationLock.current = false;
            setWorkflowScreenBusy(false);
          }
        }
      })();
    },
    [
      boardData,
      resolveDragPayload,
      openIncomingReview,
      applyMailroomMove,
      afterLaneMoveCompleted,
      patchLane.isPending,
      dispatchPreset,
      partialPreset,
    ],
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

  useEffect(() => {
    if (mobileDrag) {
      targetDockEntrance.setValue(48);
      Animated.spring(targetDockEntrance, { toValue: 0, speed: 22, bounciness: 0, useNativeDriver: true }).start(({ finished }) => {
        if (!finished) return;
        setMobileDockStates((current) => Object.fromEntries(mobileDropTargets.map((target) => [target, transitionWorkflowDockState(current[target], 'idle')])) as Partial<Record<MailroomColumnId, WorkflowDockState>>);
      });
    } else {
      targetDockEntrance.setValue(1);
    }
  }, [mobileDrag != null, targetDockEntrance, mobileDropTargets]);

  const mobilePendingDockTarget = useRef<MailroomColumnId | null>(null);
  const mobileUnmounted = useRef(false);
  const mobileDockMoveEpoch = useRef(0);

  useEffect(() => {
    if (mobileDrag != null || mobilePoFlight != null || workflowOperationLock.current) return;
    setMobileDockStates({});
  }, [mobileDrag, mobilePoFlight]);

  useEffect(() => {
    mobileUnmounted.current = false;
    return () => {
    mobileUnmounted.current = true;
    mobileDockMoveEpoch.current += 1;
    poFlightX.stopAnimation();
    poFlightY.stopAnimation();
    poFlightScale.stopAnimation();
    poFlightOpacity.stopAnimation();
    workflowOperationLock.current = false;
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
      setMobileIncomingDockState('hidden');
      return;
    }
    setMobileIncomingDockState('entering');
    const frame = requestAnimationFrame(() => {
      setMobileIncomingDockState((s) => transitionWorkflowDockState(s, 'idle'));
      mobileIncomingTargetRef.current?.measureInWindow((left, top, width, height) => {
        setMobileIncomingTargetBounds({ left, top, right: left + width, bottom: top + height });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [mobileIncomingDrag]);

  const mobileIncomingDragRow = mobileIncomingDrag
    ? needsReview.find((r) => r.id === mobileIncomingDrag.id)
    : undefined;

  const mobileWorkflowOverlayVisible =
    mobileDrag != null || mobilePoFlight != null || mobileIncomingDrag != null;

  const incomingReviewDockCopy = mailroomIncomingReviewDockCopy();
  const incomingPointerOverTarget =
    !!mobileIncomingDrag &&
    !!mobileIncomingTargetBounds &&
    mobileIncomingDrag.x >= mobileIncomingTargetBounds.left &&
    mobileIncomingDrag.x <= mobileIncomingTargetBounds.right &&
    mobileIncomingDrag.y >= mobileIncomingTargetBounds.top &&
    mobileIncomingDrag.y <= mobileIncomingTargetBounds.bottom;
  const incomingDockVisual = deriveDockStationState(mobileIncomingDockState, incomingPointerOverTarget);

  const measureIncomingReviewDock = useCallback(
    (bounds: { left: number; top: number; right: number; bottom: number }) => {
      setMobileIncomingTargetBounds(bounds);
    },
    [],
  );

  const workflowDockBottom = 88 + safeAreaInsets.bottom;

  const finishMobileDrag = useCallback((x: number, y: number, dragged: boolean) => {
    if (!mobileDrag || workflowOperationLock.current) return;
    const target = dragged ? mobileDropTargets.find((id) => {
      const bounds = mobileTargetBounds[id];
      return bounds && x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    }) : undefined;
    if (!target) {
      setMobileDrag(null);
      setMobileDockStates({});
      return;
    }
    const snapshot = mobileDrag;
    const lineIds = snapshot.line
      ? [snapshot.line.salesOrderLineId]
      : mailroomLineIdsForPoDrag(snapshot.card, snapshot.sourceColumn);
    const bounds = mobileTargetBounds[target];
    if (!bounds || lineIds.length === 0) { setMobileDrag(null); return; }

    const needsConfirmationModal = target === 'dispatched' || target === 'partial_dispatched';
    const fastLaneMove = !needsConfirmationModal;
    const movePayload = { card: snapshot.card, lineIds };
    const moveKind = snapshot.line ? ('line' as const) : ('po' as const);

    workflowOperationLock.current = true;
    mobilePendingDockTarget.current = target;
    setDetailSalesOrderId(null);
    setMailroomPoInspect(null);
    setWorkflowScreenBusy(true);

    // Open dispatch / partial modals immediately — do not wait for the PO flight animation.
    if (needsConfirmationModal) {
      void (async () => {
        try {
          const result = await applyMailroomMove(
            snapshot.sourceColumn,
            target,
            movePayload,
            moveKind,
          );
          if (result === 'confirmation') {
            setWorkflowScreenBusy(false);
            setMobileDrag(null);
            setMobilePoFlight(null);
            setMobileDockStates({});
            return;
          }
          mobilePendingDockTarget.current = null;
          if (result === 'failed') {
            void awaitMailroomBoardRefresh();
          }
        } catch (error) {
          toast.error(errorMessageFromUnknown(error, 'Could not open dispatch'));
          mobilePendingDockTarget.current = null;
        } finally {
          setMobileDrag(null);
          setWorkflowScreenBusy(false);
          if (mobilePendingDockTarget.current == null) {
            workflowOperationLock.current = false;
          }
        }
      })();
      return;
    }

    const destinationX = (bounds.left + bounds.right) / 2;
    const destinationY = (bounds.top + bounds.bottom) / 2;
    poFlightX.setValue(x - 104);
    poFlightY.setValue(y - 34);
    poFlightScale.setValue(1);
    poFlightOpacity.setValue(1);
    setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'receiving') }));
    setMobilePoFlight({ card: snapshot.card, target });
    const moveEpoch = ++mobileDockMoveEpoch.current;
    let awaitingConfirmation = false;

    const runAnimation = (animations: Animated.CompositeAnimation[]) =>
      new Promise<boolean>((resolve) => {
        Animated.parallel(animations).start(({ finished }) => resolve(!!finished));
      });

    const isMoveStale = () =>
      mobileUnmounted.current || moveEpoch !== mobileDockMoveEpoch.current;

    void (async () => {
      setWorkflowScreenBusy(true);
      try {
        const flightMs = fastLaneMove ? 200 : 360;
        const consumeMs = fastLaneMove ? 140 : 210;
        const closingMs = fastLaneMove ? 90 : 260;
        const arrived = await runAnimation([
          Animated.timing(poFlightX, { toValue: destinationX - 104, duration: flightMs, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
          Animated.timing(poFlightY, { toValue: destinationY - 34, duration: flightMs, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
        ]);
        if (!arrived || isMoveStale()) throw new Error('PO docking animation was interrupted');

        setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'po-entering') }));
        const consumed = await runAnimation([
          Animated.timing(poFlightY, { toValue: destinationY - 18, duration: consumeMs, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
          Animated.timing(poFlightScale, { toValue: 0.08, duration: consumeMs, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
        ]);
        if (!consumed || isMoveStale()) throw new Error('PO consumption animation was interrupted');

        setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'consuming') }));
        await runAnimation([Animated.delay(fastLaneMove ? 60 : 150)]);
        if (isMoveStale()) return;
        setMobilePoFlight(null);
        setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'closing') }));
        await runAnimation([Animated.delay(closingMs)]);
        if (isMoveStale()) return;

        const result = await applyMailroomMove(snapshot.sourceColumn, target, movePayload, moveKind);
        if (isMoveStale()) return;

        if (result === 'confirmation') {
          awaitingConfirmation = true;
          setWorkflowScreenBusy(false);
          setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'closing') }));
          return;
        }
        mobilePendingDockTarget.current = null;
        const dockVisual =
          result === 'completed' ? 'accepted' : result === 'failed' ? 'error' : 'closing';
        setMobileDockStates((current) => ({
          ...current,
          [target]: transitionWorkflowDockState(current[target], dockVisual),
        }));
        if (result === 'completed') {
          await afterLaneMoveCompleted(snapshot.sourceColumn, target);
        } else if (result === 'failed') {
          void awaitMailroomBoardRefresh();
        }
      } catch (error) {
        if (!isMoveStale()) {
          setMobilePoFlight(null);
          setMobileDockStates((current) => ({ ...current, [target]: transitionWorkflowDockState(current[target], 'error') }));
          toast.error(errorMessageFromUnknown(error, 'Could not complete the workflow move'));
        }
        mobilePendingDockTarget.current = null;
      } finally {
        if (!isMoveStale()) setMobileDrag(null);
        if (!awaitingConfirmation && !isMoveStale()) {
          workflowOperationLock.current = false;
          setWorkflowScreenBusy(false);
        }
      }
    })().catch(() => {
      // Swallow late rejections after unmount or superseded drag.
    });
  }, [
    mobileDrag,
    mobileDropTargets,
    mobileTargetBounds,
    applyMailroomMove,
    poFlightX,
    poFlightY,
    poFlightScale,
    poFlightOpacity,
    afterLaneMoveCompleted,
    awaitMailroomBoardRefresh,
  ]);

  const renderWorkflowDockStations = useCallback(() => {
    if (!mobileDrag) return null;
    return mobileDropTargets.map((target) => {
      const copy = mailroomDockStationCopy(target);
      const bounds = mobileTargetBounds[target];
      const pointerOverTarget =
        !!bounds &&
        mobileDrag.x >= bounds.left &&
        mobileDrag.x <= bounds.right &&
        mobileDrag.y >= bounds.top &&
        mobileDrag.y <= bounds.bottom;
      const storedState = mobileDockStates[target];
      const state = deriveDockStationState(storedState, pointerOverTarget);
      const activeVisual =
        pointerOverTarget ||
        state === 'receiving' ||
        state === 'po-entering' ||
        state === 'consuming';
      return (
        <WorkflowDockingStation
          key={target}
          destination={target}
          label={copy.label}
          description={copy.description}
          tone={copy.tone}
          lidTint={copy.lidTint}
          cavityTint={copy.cavityTint}
          active={activeVisual}
          state={state}
          onMeasured={(nextBounds) => measureMobileDockTarget(target, nextBounds)}
          onRef={(node) => {
            if (node) mobileTargetRefs.current.set(target, node);
            else mobileTargetRefs.current.delete(target);
          }}
        />
      );
    });
  }, [mobileDrag, mobileDropTargets, mobileTargetBounds, mobileDockStates, measureMobileDockTarget]);

  const WebDnD =
    Platform.OS === 'web'
      ? (require('./PoMailroomBoardDnd.web') as typeof import('./PoMailroomBoardDnd.web'))
          .PoMailroomBoardWebDnD
      : null;

  // Phone + tablet web use the native column chrome (stage cards + mobile drag). Desktop web keeps DnD.
  const useWebDnD = Platform.OS === 'web' && WebDnD && isDesktop;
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
      if (workflowOperationLock.current && !confirmationOwnsLock) return;
      workflowOperationLock.current = true;
      setWorkflowScreenBusy(true);
      const lineIds = partialPreset.lineIds;
      const src = pendingMailroomMoveSource.current ?? 'packing';
      try {
        await patchLane.mutateAsync({
          salesOrderLineIds: lineIds,
          lane: 'PARTIAL_DISPATCHED',
          partialReason: rows[0]
            ? {
                reasonCategory: rows[0].reasonCategory,
                explanation: rows[0].explanation.trim(),
                expectedResolutionAt: rows[0].expectedResolutionAt.trim() || null,
              }
            : undefined,
        });
        const target = mobilePendingDockTarget.current;
        if (target) {
          setMobileDockStates((current) => ({
            ...current,
            [target]: transitionWorkflowDockState(current[target], 'accepted'),
          }));
        }
        pendingMailroomMoveSource.current = null;
        toast.success('Moved to Outstanding items');
        await afterLaneMoveCompleted(src, 'partial_dispatched');
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not save reasons'));
        throw e;
      } finally {
        setPartialPreset(null);
        dismissMailroomConfirmation();
        workflowOperationLock.current = false;
        setWorkflowScreenBusy(false);
      }
    },
    [partialPreset, patchLane, afterLaneMoveCompleted, dismissMailroomConfirmation],
  );

  const submitEditHoldReason = useCallback(
    async (rows: PartialReasonRow[]) => {
      const row = rows[0];
      if (!row) return;
      try {
        await patchPartialReason.mutateAsync({
          salesOrderLineId: row.salesOrderLineId,
          reasonCategory: row.reasonCategory,
          explanation: row.explanation.trim(),
          expectedResolutionAt: row.expectedResolutionAt.trim() || null,
        });
        setEditHoldLines(null);
        toast.success('Hold reason updated');
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not update hold reason'));
        throw e;
      }
    },
    [patchPartialReason],
  );

  const webMailroomDragBlocked =
    workflowScreenBusy ||
    patchLane.isPending ||
    dispatchPreset != null ||
    partialPreset != null ||
    mobilePoFlight != null;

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
          width: mailroomCompactStages ? phoneSectionWidth : boardFlow === 'vertical' ? '100%' : widthPx,
          minWidth: mailroomCompactStages || boardFlow === 'vertical' ? undefined : 260,
          maxWidth: mailroomCompactStages ? phoneSectionWidth : '100%',
          minHeight: mailroomCompactStages ? phoneSectionMinHeight : undefined,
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
          style={{
            maxHeight: mailroomCompactStages
              ? Math.max(360, phoneSectionMinHeight - 100)
              : mailroomColumnBodyHeightPx(meta.column, boardLayout.columnsForFlow),
            flexGrow: mailroomCompactStages ? 1 : 0,
          }}
        >
          {showMobileWorkflowUi && rows.length > 0 ? (
            <Text className="text-[10px] text-muted text-center px-2 pb-3">
              Hold ≡ briefly, drag to Review below. After you confirm, the PO moves to To be Dispatched.
            </Text>
          ) : null}
          {rows.length === 0 ? (
            <Text className="text-[11px] text-muted text-center py-4 px-2">
              New customer POs appear here from WhatsApp, email, uploads, quotes, and manual sales orders
            </Text>
          ) : (
            rows.map((row: MailroomIncomingRow) => (
              <PoMailroomIncomingCard
                key={row.id}
                row={row}
                showConfirmButton={mailroomCompactStages}
                onOpenReview={() => openIncomingReview(row.id)}
                onMobileDragStart={(x, y) => {
                  if (workflowOperationLock.current) return;
                  setMobileIncomingDrag({ id: row.id, x, y });
                }}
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
        {!isPhone ? (
          <MailroomColumnBodyResizeHandle
            columnId={meta.column}
            currentHeightPx={mailroomColumnBodyHeightPx(meta.column, boardLayout.columnsForFlow)}
            onResize={boardLayout.setColumnBodyHeight}
          />
        ) : null}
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
          width: mailroomCompactStages ? phoneSectionWidth : boardFlow === 'vertical' ? '100%' : widthPx,
          minWidth: mailroomCompactStages || boardFlow === 'vertical' ? undefined : 260,
          maxWidth: mailroomCompactStages ? phoneSectionWidth : '100%',
          minHeight: mailroomCompactStages ? phoneSectionMinHeight : undefined,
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
          style={{
            maxHeight: mailroomCompactStages
              ? Math.max(360, phoneSectionMinHeight - 100)
              : mailroomColumnBodyHeightPx(columnId, boardLayout.columnsForFlow),
            flexGrow: mailroomCompactStages ? 1 : 0,
          }}
        >
          {cards.length === 0 ? (
            <View className="py-4 px-2 items-center gap-2">
              <Text className="text-[11px] text-muted text-center">
                {columnId === 'dispatched'
                  ? 'No dispatched POs yet'
                  : columnId === 'to_be_dispatched'
                    ? 'No open POs yet. Confirm customer POs in PO inbox; they appear here for dispatch.'
                    : columnId === 'packing'
                      ? 'Nothing in packing yet. Move confirmed POs here when ready to pack.'
                      : columnId === 'partial_dispatched'
                        ? 'No POs with outstanding balance yet.'
                        : 'Empty'}
              </Text>
              {columnId === 'to_be_dispatched' ? (
                <Button
                  label="Open PO inbox"
                  size="sm"
                  variant="secondary"
                  onPress={() => router.push('/inventory/inbound-orders' as never)}
                />
              ) : null}
            </View>
          ) : (
            cards.map((card) => (
              <PoMailroomPoCard
                key={`${columnId}-${card.salesOrderId}`}
                card={card}
                wide={wide}
                summaryOnly={mailroomCompactStages}
                expanded={mailroomCompactStages ? false : expandedPoIds.has(card.salesOrderId)}
                onToggleExpand={() =>
                  mailroomCompactStages
                    ? setMailroomPoInspect({ card, columnId })
                    : togglePoExpanded(card.salesOrderId)
                }
                onOpenDetails={() =>
                  mailroomCompactStages
                    ? setMailroomPoInspect({ card, columnId })
                    : openMailroomPoDetail(card.salesOrderId)
                }
                poDragHandle={
                  allowDrag && card.lines[0]?.mailroomLane !== 'DISPATCHED' ? (
                    <PoMailroomDragGrip
                      label={`Move PO ${poLabelFromCard(card)}`}
                      onDragStart={(x, y) => {
                        if (workflowOperationLock.current || patchLane.isPending || mobilePoFlight != null) {
                          return;
                        }
                        setMobileDrag({ sourceColumn: columnId, card, line: null, x, y });
                      }}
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
                    onEditHoldReason={
                      columnId === 'partial_dispatched'
                        ? (l) => setEditHoldLines([l])
                        : undefined
                    }
                  />
                )}
              />
            ))
          )}
        </ScrollView>
        {!isPhone ? (
          <MailroomColumnBodyResizeHandle
            columnId={columnId}
            currentHeightPx={mailroomColumnBodyHeightPx(columnId, boardLayout.columnsForFlow)}
            onResize={boardLayout.setColumnBodyHeight}
          />
        ) : null}
      </View>
    );
  };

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
      {boardFlow === 'free' && !isPhone ? (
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
              alignItems: mailroomCompactStages ? 'center' : 'flex-start',
              width: mailroomCompactStages ? '100%' : undefined,
              paddingBottom: 8,
            }}
            className="flex-1 w-full"
          >
            {visibleMailroomColumns.map((col, i) => (
              <View key={col.column} className={mailroomCompactStages ? 'w-full items-center' : undefined}>
                {renderColumn(col.column, col, i)}
              </View>
            ))}
          </ScrollView>
        )}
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
        onClear={() => setBoardFilters(defaultMailroomBoardFilters(mailroomCompactStages))}
        searchHint={inventorySearchHint(boardFilters.q, isSearchBelowMin, isSearchReloading)}
        resultCount={{ shown: filteredPoCardCount, total: totalPoCardCount }}
        customerOptions={boardData?.filterOptions?.customers ?? []}
        onResetLayout={boardLayout.resetLayout}
        boardFlow={boardFlow}
        onBoardFlowChange={(next) =>
          boardLayout.setBoardFlow(next, next === 'free' && isPhone ? 'vertical' : 'auto')
        }
        showLayoutToggle={!isPhone}
        onOpenDispatchStock={() => setDispatchStockOpen(true)}
        onDownloadAll={() =>
          void downloadMailroomBoardXlsx(apiBoardFilters as unknown as Record<string, unknown>)
        }
      />
      {(board.hasMoreAccepted || board.hasMoreIncoming || boardData?.meta?.truncated) ? (
        <View className="mx-1 mb-2 gap-2 rounded-xl border border-border bg-card px-3 py-2">
          {boardData?.meta?.truncated ? (
            <Text className="text-xs text-warning">
              Board safety cap reached ({boardData.meta.acceptedInboundLoaded} accepted /{' '}
              {boardData.meta.incomingLoaded} incoming loaded). Use load more or narrow filters.
            </Text>
          ) : null}
          {board.hasMoreAccepted ? (
            <Button
              label={
                board.loadingMore === 'accepted'
                  ? 'Loading accepted POs…'
                  : `Load more accepted POs (${boardData?.meta?.acceptedInboundTotal ?? 0} total)`
              }
              size="sm"
              variant="secondary"
              disabled={board.loadingMore === 'accepted'}
              onPress={() => void board.loadMoreAccepted()}
            />
          ) : null}
          {board.hasMoreIncoming ? (
            <Button
              label={
                board.loadingMore === 'incoming'
                  ? 'Loading incoming POs…'
                  : `Load more incoming POs (${boardData?.meta?.incomingTotal ?? 0} total)`
              }
              size="sm"
              variant="secondary"
              disabled={board.loadingMore === 'incoming'}
              onPress={() => void board.loadMoreIncoming()}
            />
          ) : null}
          {board.loadMoreError?.accepted ? (
            <Text className="text-xs text-danger">{board.loadMoreError.accepted}</Text>
          ) : null}
          {board.loadMoreError?.incoming ? (
            <Text className="text-xs text-danger">{board.loadMoreError.incoming}</Text>
          ) : null}
        </View>
      ) : null}
      </View>
      <View
        className={webPageGrow ? 'min-h-[420px] w-full' : 'flex-1 min-h-0 min-h-[320px]'}
      >
      {useWebDnD ? (
        <WebDnD
          board={columns}
          needsReview={needsReview}
          onReviewPo={openIncomingReview}
          onDragEnd={onDragEnd!}
          dragDisabled={webMailroomDragBlocked}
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
          onOpenPoDetail={openMailroomPoDetail}
          onEditHoldReason={(line) => setEditHoldLines([line])}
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

      {portalMailroomMobileWorkflow(
        <View
          pointerEvents="box-none"
          style={
            {
              position: 'fixed',
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
              width: '100%',
              zIndex: 9998,
            } as object
          }
        >
          <MailroomWorkflowGlassOverlay visible={mobileWorkflowOverlayVisible} />
          {mobileIncomingDrag ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                width: '100%',
                bottom: workflowDockBottom,
                zIndex: 2,
                paddingHorizontal: 16,
              }}
            >
              <MailroomWorkflowFloatingDock>
                <WorkflowDockingStation
                  destination="po"
                  label={incomingReviewDockCopy.label}
                  description={incomingReviewDockCopy.description}
                  tone={incomingReviewDockCopy.tone}
                  lidTint={incomingReviewDockCopy.lidTint}
                  cavityTint={incomingReviewDockCopy.cavityTint}
                  active={incomingPointerOverTarget || incomingDockVisual === 'receiving'}
                  state={incomingDockVisual}
                  onMeasured={measureIncomingReviewDock}
                  onRef={(node) => {
                    mobileIncomingTargetRef.current = node;
                  }}
                />
              </MailroomWorkflowFloatingDock>
            </View>
          ) : null}
          {mobileDrag && mobileDropTargets.length > 0 ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                width: '100%',
                bottom: workflowDockBottom,
                zIndex: 2,
              }}
            >
              <Animated.View style={{ transform: [{ translateY: targetDockEntrance }] }}>
                <MailroomWorkflowFloatingDock>
                  {renderWorkflowDockStations()}
                </MailroomWorkflowFloatingDock>
              </Animated.View>
            </View>
          ) : null}
          {mobileIncomingDrag && mobileIncomingDragRow ? (
            <MailroomIncomingDragPreview
              row={mobileIncomingDragRow}
              x={mobileIncomingDrag.x}
              y={mobileIncomingDrag.y}
            />
          ) : null}
          {mobileDrag && !mobilePoFlight ? (
            <MailroomPoDragPreview card={mobileDrag.card} x={mobileDrag.x} y={mobileDrag.y} />
          ) : null}
          {mobilePoFlight ? (
            <Animated.View
              pointerEvents="none"
              style={[
                { position: 'fixed', zIndex: 10002 } as object,
                {
                  transform: [{ translateX: poFlightX }, { translateY: poFlightY }, { scale: poFlightScale }],
                  opacity: poFlightOpacity,
                },
              ]}
            >
              <MailroomPoGlassChip card={mobilePoFlight.card} />
            </Animated.View>
          ) : null}
        </View>,
        showMobileWorkflowUi &&
          Platform.OS === 'web' &&
          mobileWorkflowOverlayVisible,
      )}



      {/* Native drag UI lives in a transparent window-level modal so its
          measureInWindow targets and PanResponder page coordinates share the
          same coordinate space, independent of parent scroll/overflow. */}
      {Platform.OS !== 'web' ? (
        <Modal
          transparent
          visible={showMobileWorkflowUi && mobileWorkflowOverlayVisible}
          animationType="none"
          statusBarTranslucent
          {...(Platform.OS === 'android' ? { navigationBarTranslucent: true } : {})}
          onRequestClose={() => {
            if (workflowOperationLock.current) return;
            setMobileDrag(null);
            setMobilePoFlight(null);
            setMobileIncomingDrag(null);
          }}
        >
          <View pointerEvents="box-none" style={{ flex: 1 }}>
            <MailroomWorkflowGlassOverlay visible={mobileWorkflowOverlayVisible} />
            {mobileIncomingDrag ? (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: workflowDockBottom,
                  zIndex: 20,
                  paddingHorizontal: 16,
                }}
              >
                <MailroomWorkflowFloatingDock>
                  <WorkflowDockingStation
                    destination="po"
                    label={incomingReviewDockCopy.label}
                    description={incomingReviewDockCopy.description}
                    tone={incomingReviewDockCopy.tone}
                    lidTint={incomingReviewDockCopy.lidTint}
                    cavityTint={incomingReviewDockCopy.cavityTint}
                    active={incomingPointerOverTarget || incomingDockVisual === 'receiving'}
                    state={incomingDockVisual}
                    onMeasured={measureIncomingReviewDock}
                    onRef={(node) => {
                      mobileIncomingTargetRef.current = node;
                    }}
                  />
                </MailroomWorkflowFloatingDock>
              </View>
            ) : null}
            {mobileDrag && mobileDropTargets.length > 0 ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  { position: 'absolute', left: 0, right: 0, bottom: workflowDockBottom, zIndex: 20 },
                  { transform: [{ translateY: targetDockEntrance }] },
                ]}
              >
                <MailroomWorkflowFloatingDock>
                  {renderWorkflowDockStations()}
                </MailroomWorkflowFloatingDock>
              </Animated.View>
            ) : null}
            {mobileIncomingDrag && mobileIncomingDragRow ? (
              <MailroomIncomingDragPreview
                row={mobileIncomingDragRow}
                x={mobileIncomingDrag.x}
                y={mobileIncomingDrag.y}
                fixedOnWeb={false}
              />
            ) : null}
            {mobileDrag && !mobilePoFlight ? (
              <MailroomPoDragPreview
                card={mobileDrag.card}
                x={mobileDrag.x}
                y={mobileDrag.y}
                fixedOnWeb={false}
              />
            ) : null}
            {mobilePoFlight ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  { position: 'absolute', left: 0, top: 0, zIndex: 10, elevation: 10 },
                  {
                    transform: [{ translateX: poFlightX }, { translateY: poFlightY }, { scale: poFlightScale }],
                    opacity: poFlightOpacity,
                  },
                ]}
              >
                <MailroomPoGlassChip card={mobilePoFlight.card} />
              </Animated.View>
            ) : null}
          </View>
        </Modal>
      ) : null}


      <MailroomDispatchConfirmModal
        key={`dispatch-confirm-${dispatchModalKey}`}
        visible={dispatchPreset != null}
        preset={dispatchPreset}
        onClose={() => {
          setDispatchPreset(null);
          dismissMailroomConfirmation();
        }}
        onSuccess={handleDispatchConfirmSuccess}
      />



      <MailroomPartialReasonModal
        key={`partial-reason-${partialModalKey}`}
        visible={partialPreset != null}
        lines={partialReasonLines}
        busy={patchLane.isPending}
        onClose={() => {
          setPartialPreset(null);
          dismissMailroomConfirmation();
        }}
        onSubmit={submitPartialReasons}
      />

      <MailroomPartialReasonModal
        visible={editHoldLines != null}
        mode="edit"
        lines={editHoldLines ?? []}
        busy={patchPartialReason.isPending}
        onClose={() => setEditHoldLines(null)}
        onSubmit={submitEditHoldReason}
      />

      <MailroomPoLinesSheet
        inspect={mailroomPoInspect}
        onClose={() => setMailroomPoInspect(null)}
        onEditHoldReason={(line) => setEditHoldLines([line])}
      />
      <MailroomDispatchStockSheet
        visible={dispatchStockOpen}
        onClose={() => setDispatchStockOpen(false)}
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
        onMailroomWorkflowTransition={handleInboundMailroomWorkflowTransition}
        onAccepted={(_salesOrderId, soNumber) => {
          toast.success(soNumber ? `Sales order ${soNumber} confirmed` : 'Sales order confirmed');
        }}
        onRejected={() => {
          toast.success('PO ignored');
        }}
        onDelete={
          reviewInboundId
            ? () => {
                const inboundId = reviewInboundId;
                void confirmThenRun(
                  'Delete customer PO?',
                  'This removes the PO from the inbox and deletes the linked draft sales order.',
                  async () => {
                    setReviewInboundId(null);
                    beginMailroomScreenTransition();
                    try {
                      await deleteInbound.mutateAsync(inboundId);
                      toast.success('Customer PO deleted');
                      await awaitMailroomBoardRefresh();
                    } catch (e) {
                      toast.error(errorMessageFromUnknown(e, 'Could not delete customer PO'));
                    } finally {
                      workflowOperationLock.current = false;
                      setWorkflowScreenBusy(false);
                    }
                  },
                );
              }
            : undefined
        }
      />

      {Platform.OS === 'web' ? (
        <MailroomWorkflowBusyOverlay visible={workflowScreenBusy} />
      ) : (
        <Modal transparent visible={workflowScreenBusy} animationType="fade" statusBarTranslucent>
          <MailroomWorkflowBusyOverlay visible={workflowScreenBusy} />
        </Modal>
      )}
    </View>
  );
}