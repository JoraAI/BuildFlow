/**
 * Enterprise IM — PO mailroom kanban (open → packaging → dispatched).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, Platform, RefreshControl } from 'react-native';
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
import { MailroomPoDetailDrawer } from '@/components/inventory/MailroomPoDetailDrawer.web';
import { mailroomDragTransitionAllowed } from '@/components/inventory/mailroom-queue-lanes';
import { errorMessageFromUnknown } from '@/utils/validation-errors';
import { confirmThenRun } from '@/utils/confirm';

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
  const { isPhone, isDesktop } = useViewport();
  const board = useMailroomBoard();
  const patchLane = usePatchMailroomLane();
  const qc = useQueryClient();
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [expandedPoIds, setExpandedPoIds] = useState<Set<string>>(() => new Set());
  const [dispatchPreset, setDispatchPreset] = useState<MailroomDispatchPreset | null>(null);
  const [partialPreset, setPartialPreset] = useState<{
    card: MailroomPoCard;
    lineIds: string[];
  } | null>(null);
  const [detailSalesOrderId, setDetailSalesOrderId] = useState<string | null>(null);
  const [reviewInboundId, setReviewInboundId] = useState<string | null>(null);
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
  const columns = boardData
    ? {
        ...boardData,
        partialDispatched: boardData.partialDispatched ?? [],
      }
    : { ...emptyBoard, needsReview: [], summary: undefined };

  useEffect(() => {
    const first = columns.openPos[0]?.salesOrderId ?? columns.yetToDispatch[0]?.salesOrderId;
    if (!first) return;
    setExpandedPoIds((prev) => (prev.size > 0 ? prev : new Set([first])));
  }, [columns.openPos, columns.yetToDispatch]);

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
        return { card, lineIds: card.lines.map((l) => l.salesOrderLineId) };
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

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      if (!result.destination || !boardData) return;
      const destCol = mailroomColumnForDroppable(result.destination.droppableId);
      const srcCol = mailroomColumnForDroppable(result.source.droppableId);
      if (!destCol || !srcCol) return;
      if (destCol.column === srcCol.column) return;

      const dnd = require('./PoMailroomBoardDnd.web') as typeof import('./PoMailroomBoardDnd.web');
      const { baseId } = dnd.parseCompositeDraggableId(result.draggableId);

      if (!mailroomDragTransitionAllowed(srcCol.column, destCol.column)) {
        toast.error('That stage change is not allowed');
        return;
      }

      if (srcCol.column === 'po') {
        if (destCol.column !== 'to_be_dispatched') return;
        const inboundId = parseInboundDraggableId(baseId);
        if (inboundId) openIncomingReview(inboundId);
        return;
      }

      const payload = resolveDragPayload(baseId, srcCol.column);
      if (!payload) return;

      if (destCol.column === 'dispatched') {
        if (srcCol.column !== 'packing' && srcCol.column !== 'partial_dispatched') return;
        const hasOutstanding = payload.card.lines.some(
          (l) => payload.lineIds.includes(l.salesOrderLineId) && l.remainingQty > 0.0001,
        );
        if (srcCol.column === 'partial_dispatched' && hasOutstanding) {
          setDispatchPreset({ card: payload.card, lineIds: payload.lineIds });
          return;
        }
        if (srcCol.column === 'packing') {
          setDispatchPreset({ card: payload.card, lineIds: payload.lineIds });
          return;
        }
        toast.error('All outstanding quantities must be dispatched first');
        return;
      }

      if (destCol.column === 'partial_dispatched') {
        setPartialPreset({ card: payload.card, lineIds: payload.lineIds });
        return;
      }

      if (destCol.laneApi) {
        void patchLane.mutateAsync({
          salesOrderLineIds: payload.lineIds,
          lane: destCol.laneApi,
        }).catch((e) => toast.error(errorMessageFromUnknown(e, 'Could not update stage')));
      }
    },
    [boardData, patchLane, resolveDragPayload, openIncomingReview],
  );

  const WebDnD =
    Platform.OS === 'web'
      ? (require('./PoMailroomBoardDnd.web') as typeof import('./PoMailroomBoardDnd.web'))
          .PoMailroomBoardWebDnD
      : null;

  const useWebDnD = Platform.OS === 'web' && WebDnD;
  const dndLayout = isDesktop && !isPhone ? 'row' : 'column';

  const submitPartialReasons = useCallback(
    (rows: PartialReasonRow[]) => {
      if (!partialPreset) return;
      void patchLane
        .mutateAsync({
          salesOrderLineIds: partialPreset.lineIds,
          lane: 'PARTIAL_DISPATCHED',
          partialReasons: rows.map((r) => ({
            salesOrderLineId: r.salesOrderLineId,
            reasonCategory: r.reasonCategory,
            explanation: r.explanation.trim(),
            expectedResolutionAt: r.expectedResolutionAt.trim() || null,
          })),
        })
        .then(() => {
          setPartialPreset(null);
          toast.success('Moved to Partial Dispatched');
        })
        .catch((e) => toast.error(errorMessageFromUnknown(e, 'Could not save reasons')));
    },
    [partialPreset, patchLane],
  );

  const beginNativeDispatch = useCallback((card: MailroomPoCard, line?: MailroomBoardLine) => {
    if (line && line.mailroomLane !== 'PACKAGING' && line.mailroomLane !== 'PARTIAL_DISPATCHED') return;
    if (
      !line &&
      !card.lines.some((l) => l.mailroomLane === 'PACKAGING' || l.mailroomLane === 'PARTIAL_DISPATCHED')
    )
      return;
    setDispatchPreset({
      card,
      lineIds: line ? [line.salesOrderLineId] : card.lines.filter((l) => l.mailroomLane === 'PACKAGING').map((l) => l.salesOrderLineId),
    });
  }, []);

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

  const renderIncomingColumn = (meta: (typeof MAILROOM_COLUMNS)[number]) => {
    const rows = needsReview;
    return (
      <View
        key="incoming"
        className={`rounded-2xl border-2 overflow-hidden mb-3 flex-1 min-w-[220px] ${meta.borderClass}`}
      >
        <View className={`px-3 py-2 border-b border-border/60 ${meta.headerClass}`}>
          <Text className="text-xs font-bold text-text uppercase tracking-wide">{meta.title}</Text>
          <Text className="text-[10px] text-muted">{meta.subtitle}</Text>
          <Text className="text-[10px] font-semibold text-muted mt-0.5">{rows.length} PO(s)</Text>
        </View>
        <View className="p-2">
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
              />
            ))
          )}
        </View>
      </View>
    );
  };

  const renderColumn = (columnId: MailroomColumnId, meta: (typeof MAILROOM_COLUMNS)[number]) => {
    if (columnId === 'po') return renderIncomingColumn(meta);
    const cards = cardsForColumn(columnId, columns);
    const allowDrag = columnId !== 'dispatched';
    return (
      <View
        key={columnId}
        className={`rounded-2xl border-2 overflow-hidden mb-3 flex-1 min-w-[220px] ${meta.borderClass}`}
      >
        <View className={`px-3 py-2 border-b border-border/60 ${meta.headerClass}`}>
          <Text className="text-xs font-bold text-text uppercase tracking-wide">{meta.title}</Text>
          <Text className="text-[10px] text-muted">{meta.subtitle}</Text>
          <Text className="text-[10px] font-semibold text-muted mt-0.5">{cards.length} PO(s)</Text>
        </View>
        <View className="p-2">
          {cards.length === 0 ? (
            <Text className="text-[11px] text-muted text-center py-4 px-2">
              {columnId === 'dispatched' ? 'No dispatched POs yet' : 'Empty'}
            </Text>
          ) : (
            cards.map((card) => (
              <PoMailroomPoCard
                key={`${columnId}-${card.salesOrderId}`}
                card={card}
                expanded={expandedPoIds.has(card.salesOrderId)}
                onToggleExpand={() => togglePoExpanded(card.salesOrderId)}
                poDragHandle={
                  allowDrag && card.lines[0]?.mailroomLane !== 'DISPATCHED' ? (
                    <PoMailroomDragGrip
                      label={`Move PO ${poLabelFromCard(card)}`}
                      onLongPress={() => {
                        if (columnId === 'packing' || columnId === 'partial_dispatched') beginNativeDispatch(card);
                      }}
                    />
                  ) : undefined
                }
                renderLine={(line) => (
                  <PoMailroomLineRow
                    key={line.salesOrderLineId}
                    line={line}
                    nested
                    showDispatchedQty={columnId === 'dispatched'}
                    dragHandle={
                      allowDrag ? (
                        <PoMailroomDragGrip
                          compact
                          label={`Move line ${line.itemName}`}
                          onLongPress={() => beginNativeDispatch(card, line)}
                        />
                      ) : undefined
                    }
                  />
                )}
              />
            ))
          )}
        </View>
      </View>
    );
  };

  const hasConfirmedPo =
    columns.openPos.length > 0 ||
    columns.yetToDispatch.length > 0 ||
    (columns.partialDispatched?.length ?? 0) > 0 ||
    columns.dispatched.length > 0;

  const reviewStubRow = reviewInboundId
    ? needsReview.find((r) => r.id === reviewInboundId)
    : undefined;
  const reviewMessage =
    reviewDetail.data ?? (reviewStubRow ? mailroomIncomingStubMessage(reviewStubRow) : null);

  const nativeQueueSection = (
    <>
      {!hasConfirmedPo && !needsReview.length ? emptyQueue : null}
      {hasConfirmedPo || needsReview.length > 0 ? (
        <View className={isDesktop && !isPhone ? 'flex-row gap-2 items-start' : ''}>
          {MAILROOM_COLUMNS.map((col) => renderColumn(col.column, col))}
        </View>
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

  return (
    <View className="min-h-[360px]">
      {useWebDnD ? (
        <WebDnD
          board={columns}
          needsReview={needsReview}
          onReviewPo={openIncomingReview}
          onDragEnd={onDragEnd!}
          emptyQueue={emptyQueue}
          layout={dndLayout}
          onRefresh={refreshBoard}
        />
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 16 }}
          refreshControl={
            <RefreshControl
              refreshing={pullRefreshing}
              onRefresh={() => {
                setPullRefreshing(true);
                void board.refetch().finally(() => setPullRefreshing(false));
              }}
            />
          }
        >
          {nativeQueueSection}
        </ScrollView>
      )}

      <DashboardSummary summary={summary} />

      <MailroomDispatchConfirmModal
        visible={dispatchPreset != null}
        preset={dispatchPreset}
        onClose={() => setDispatchPreset(null)}
        onSuccess={() => {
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
        onClose={() => setPartialPreset(null)}
        onSubmit={submitPartialReasons}
      />

      {Platform.OS === 'web' ? (
        <MailroomPoDetailDrawer
          salesOrderId={detailSalesOrderId}
          onClose={() => setDetailSalesOrderId(null)}
        />
      ) : null}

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