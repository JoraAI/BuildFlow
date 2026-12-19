/**
 * Enterprise IM — PO mailroom board (queue vs draft ride staging).
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, Platform, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import type { DropResult } from '@hello-pangea/dnd';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import { Card, Button, LoadingSkeleton, Badge, BusyOverlay, useBusy } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useMailroomBoard,
  useUploadExternalInvoice,
  type MailroomPoCard,
  type MailroomStagingRide,
  type MailroomBoardLine,
} from '@/services/inbound-orders.queries';
import { inboundChannelLabel } from '@/utils/inbound-po-labels';
import { DispatchSheet, type DispatchSheetPreset } from '@/components/inventory/DispatchSheet';
import { ShipByEditModal } from '@/components/inventory/ShipByEditModal';
import { ExternalInvoiceMatchModal } from '@/components/inventory/ExternalInvoiceMatchModal';
import {
  MailroomDispatchTargetSheet,
  type MailroomDispatchTarget,
} from '@/components/inventory/MailroomDispatchTargetSheet';
import { readInboundPoFileAsBase64 } from '@/hooks/useInboundPoUpload';
import { rideDisplayName } from '@/utils/ride-display';
import { errorMessageFromUnknown } from '@/utils/validation-errors';

function slaBorder(sla: string): string {
  if (sla === 'overdue') return 'border-danger border-2';
  if (sla === 'due_soon') return 'border-amber-500 border-2';
  return 'border-border';
}

function slaBadge(sla: string): { label: string; color: 'danger' | 'warning' | 'neutral' } | null {
  if (sla === 'overdue') return { label: 'Overdue', color: 'danger' };
  if (sla === 'due_soon') return { label: 'Due soon', color: 'warning' };
  return null;
}

function poLabelFromCard(card: MailroomPoCard): string {
  return card.externalPoNumber ? `PO ${card.externalPoNumber}` : card.soNumber;
}

type BoardProps = {
  onReviewPo: (inboundId: string) => void;
};

type PendingNativeDispatch = {
  card: MailroomPoCard;
  salesOrderLineId?: string;
  lineLabel?: string;
};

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

function PoCardContent({
  card,
  onMoveDispatch,
  onEditShipBy,
  onUploadInvoice,
  compactActions,
}: {
  card: MailroomPoCard;
  onMoveDispatch: () => void;
  onEditShipBy: () => void;
  onUploadInvoice: () => void;
  compactActions?: boolean;
}) {
  const badge = slaBadge(card.sla);
  const poLabel = poLabelFromCard(card);

  return (
    <>
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1 min-w-0">
          <View className="flex-row flex-wrap items-center gap-1 mb-1">
            <Badge label={inboundChannelLabel(card.channel as never)} color="neutral" />
            {badge ? <Badge label={badge.label} color={badge.color} /> : null}
          </View>
          <Text className="text-sm font-semibold text-text" numberOfLines={1}>
            {poLabel} · {card.customerName}
          </Text>
          <Text className="text-xs text-muted mt-0.5">
            {card.lines.length} line{card.lines.length === 1 ? '' : 's'} · ship by {card.shipBy}
          </Text>
        </View>
        {Platform.OS === 'web' ? (
          <View className="items-center justify-center px-1">
            <Ionicons name="move-outline" size={22} color="#64748b" accessibilityLabel="Drag to dispatch" />
          </View>
        ) : null}
      </View>
      <View className={`flex-row flex-wrap gap-2 ${compactActions ? 'mt-2' : 'mt-3'}`}>
        <Button label="Move to dispatch" size="sm" variant="accent" onPress={onMoveDispatch} />
        {!compactActions ? (
          <>
            <Button label="Edit ship-by" size="sm" variant="secondary" onPress={onEditShipBy} />
            <Button label="Upload invoice" size="sm" variant="secondary" onPress={onUploadInvoice} />
          </>
        ) : (
          <Pressable onPress={onEditShipBy} className="px-2 py-1.5">
            <Text className="text-xs font-semibold text-primary">Ship-by</Text>
          </Pressable>
        )}
        {compactActions ? (
          <Pressable onPress={onUploadInvoice} className="px-2 py-1.5">
            <Text className="text-xs font-semibold text-muted">Invoice</Text>
          </Pressable>
        ) : null}
      </View>
    </>
  );
}

function NativeLineRow({
  line,
  onPlanLine,
}: {
  line: MailroomBoardLine;
  onPlanLine: () => void;
}) {
  return (
    <View className="flex-row items-center justify-between gap-2 py-2 border-t border-border/60 mt-1">
      <View className="flex-1 min-w-0">
        <Text className="text-xs font-medium text-text" numberOfLines={1}>
          {line.itemName}
        </Text>
        <Text className="text-[10px] text-muted">
          {line.remainingQty} {line.unit} · ship {line.shipBy}
        </Text>
      </View>
      <Button label="Plan line" size="sm" variant="secondary" onPress={onPlanLine} />
    </View>
  );
}

function StagingColumn({ rides }: { rides: MailroomStagingRide[] }) {
  if (rides.length === 0) {
    return (
      <Text className="text-sm text-muted text-center px-2 py-4">
        Staged lines appear after you add them to a draft ride. Start the ride from the trip board when ready.
      </Text>
    );
  }
  return (
    <>
      {rides.map((ride) => (
        <Card key={ride.draftRunId} className="p-3 mb-2 border border-border">
          <Text className="text-sm font-semibold text-text">
            {rideDisplayName({ rideName: ride.rideName, runNumber: ride.runNumber })} · {ride.runDate}
          </Text>
          {ride.lines.map((l) => (
            <Text key={l.salesOrderLineId} className="text-xs text-muted mt-1">
              {l.soNumber} · {l.itemName} · {l.reservedQty} {l.unit}
            </Text>
          ))}
        </Card>
      ))}
    </>
  );
}

function DashboardSummary({
  summary,
}: {
  summary: NonNullable<ReturnType<typeof useMailroomBoard>['data']>['summary'];
}) {
  if (!summary) return null;
  return (
    <View className="pt-4 pb-2 border-t border-border/80 mt-2">
      <Text className="text-sm font-bold text-text mb-2">Mailroom summary</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingRight: 16 }}
      >
        <SummaryCard label="POs to ship" value={summary.poCount} />
        <SummaryCard label="Open lines" value={summary.openLineCount} />
        <SummaryCard label="Overdue" value={summary.overdueLineCount} tone="danger" />
        <SummaryCard label="Due ≤24h" value={summary.dueSoonCount} tone="warning" />
      </ScrollView>
    </View>
  );
}

export function PoMailroomBoard({ onReviewPo }: BoardProps) {
  const router = useRouter();
  const { isPhone, isDesktop } = useViewport();
  const board = useMailroomBoard();
  const uploadInvoice = useUploadExternalInvoice();
  const qc = useQueryClient();
  const { busy, run } = useBusy();
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchPreset, setDispatchPreset] = useState<DispatchSheetPreset | null>(null);
  const [nativeTarget, setNativeTarget] = useState<PendingNativeDispatch | null>(null);
  const [shipEdit, setShipEdit] = useState<{
    title: string;
    shipBy: string;
    salesOrderId?: string;
    salesOrderLineId?: string;
  } | null>(null);
  const [invoiceReview, setInvoiceReview] = useState<{
    documentId: string;
    matches: import('@/services/inbound-orders.queries').ExternalInvoiceMatchRow[];
  } | null>(null);

  const openDispatch = useCallback((preset: DispatchSheetPreset) => {
    setDispatchPreset(preset);
    setDispatchOpen(true);
  }, []);

  const closeDispatch = useCallback(() => {
    setDispatchOpen(false);
    setDispatchPreset(null);
    void qc.invalidateQueries({ queryKey: ['inbound-orders', 'mailroom-board'] });
  }, [qc]);

  const refreshBoard = useCallback(() => {
    void board.refetch();
  }, [board]);

  const pickInvoice = useCallback(
    (card: MailroomPoCard) =>
      void run(async () => {
        const pick = await DocumentPicker.getDocumentAsync({
          type: ['application/pdf', 'image/*'],
          copyToCacheDirectory: true,
        });
        if (pick.canceled || !pick.assets?.[0]) return;
        const asset = pick.assets[0];
        const file = await readInboundPoFileAsBase64({
          uri: asset.uri,
          name: asset.name,
          mimeType: asset.mimeType ?? undefined,
        });
        const res = await uploadInvoice.mutateAsync({
          salesOrderId: card.salesOrderId,
          inboundOrderMessageId: card.inboundId,
          ...file,
        });
        setInvoiceReview({ documentId: res.documentId, matches: res.matches });
      }),
    [run, uploadInvoice],
  );

  const needsReview = board.data?.needsReview ?? [];
  const poQueue = board.data?.poQueue ?? [];
  const staging = board.data?.dispatchStaging ?? [];
  const summary = board.data?.summary;

  const findCardBySalesOrderId = useCallback(
    (salesOrderId: string) => poQueue.find((c: MailroomPoCard) => c.salesOrderId === salesOrderId),
    [poQueue],
  );

  const findCardByLineId = useCallback(
    (lineId: string) => {
      for (const card of poQueue) {
        if (card.lines.some((l: MailroomBoardLine) => l.salesOrderLineId === lineId)) return card;
      }
      return undefined;
    },
    [poQueue],
  );

  const buildPresetFromDrop = useCallback(
    (
      draggableId: string,
      target: { kind: 'new' } | { kind: 'ride'; draftRunId: string; label: string },
    ): DispatchSheetPreset | null => {
      const dropTargetLabel = target.kind === 'new' ? 'New ride' : target.label;
      if (draggableId.startsWith('po-')) {
        const salesOrderId = draggableId.slice(3);
        const card = findCardBySalesOrderId(salesOrderId);
        if (!card) return null;
        return {
          salesOrderId,
          ...(target.kind === 'ride' ? { draftRunId: target.draftRunId } : {}),
          mailroomContext: {
            poLabel: poLabelFromCard(card),
            customerName: card.customerName,
            dropTargetLabel,
            entry: 'drag_po',
          },
        };
      }
      if (draggableId.startsWith('line-')) {
        const salesOrderLineId = draggableId.slice(5);
        const card = findCardByLineId(salesOrderLineId);
        if (!card) return null;
        const line = card.lines.find((l: MailroomBoardLine) => l.salesOrderLineId === salesOrderLineId);
        return {
          salesOrderId: card.salesOrderId,
          preselectLineIds: [salesOrderLineId],
          ...(target.kind === 'ride' ? { draftRunId: target.draftRunId } : {}),
          mailroomContext: {
            poLabel: line ? `${poLabelFromCard(card)} · ${line.itemName}` : poLabelFromCard(card),
            customerName: card.customerName,
            dropTargetLabel,
            entry: 'drag_line',
          },
        };
      }
      return null;
    },
    [findCardByLineId, findCardBySalesOrderId],
  );

  const openDispatchFromNativeTarget = useCallback(
    (pending: PendingNativeDispatch, target: MailroomDispatchTarget) => {
      const { card, salesOrderLineId, lineLabel } = pending;
      const dropTargetLabel = target === 'new' ? 'New ride' : target.label;
      const preset: DispatchSheetPreset = {
        salesOrderId: card.salesOrderId,
        ...(salesOrderLineId ? { preselectLineIds: [salesOrderLineId] } : {}),
        ...(target !== 'new' ? { draftRunId: target.draftRunId } : {}),
        mailroomContext: {
          poLabel: lineLabel ? `${poLabelFromCard(card)} · ${lineLabel}` : poLabelFromCard(card),
          customerName: card.customerName,
          dropTargetLabel,
          entry: salesOrderLineId ? 'drag_line' : 'tap',
        },
      };
      setNativeTarget(null);
      openDispatch(preset);
    },
    [openDispatch],
  );

  const onDragEnd = useMemo(() => {
    if (Platform.OS !== 'web') return undefined;
    const dnd = require('./PoMailroomBoardDnd.web') as typeof import('./PoMailroomBoardDnd.web');
    return (result: DropResult) => {
      if (!result.destination) return;
      const destId = result.destination.droppableId;
      if (!dnd.isMailroomDispatchDroppable(destId)) return;
      if (destId === dnd.MAILROOM_PO_QUEUE_ID) return;
      const target = dnd.parseMailroomDropTarget(destId, staging);
      if (!target) return;
      const normalized =
        target.kind === 'new'
          ? { kind: 'new' as const }
          : { kind: 'ride' as const, draftRunId: target.draftRunId, label: target.label };
      const preset = buildPresetFromDrop(result.draggableId, normalized);
      if (preset) openDispatch(preset);
    };
  }, [buildPresetFromDrop, openDispatch, staging]);

  const WebDnD =
    Platform.OS === 'web'
      ? (require('./PoMailroomBoardDnd.web') as typeof import('./PoMailroomBoardDnd.web'))
          .PoMailroomBoardWebDnD
      : null;

  const useWebDnD = Platform.OS === 'web' && WebDnD;
  const dndLayout = isDesktop && !isPhone ? 'row' : 'column';

  const beginNativeDispatch = useCallback((card: MailroomPoCard, line?: MailroomBoardLine) => {
    setNativeTarget({
      card,
      salesOrderLineId: line?.salesOrderLineId,
      lineLabel: line?.itemName,
    });
  }, []);

  const renderPoCardActions = useCallback(
    (card: MailroomPoCard, compact?: boolean) => (
      <PoCardContent
        card={card}
        compactActions={compact}
        onMoveDispatch={() => beginNativeDispatch(card)}
        onEditShipBy={() =>
          setShipEdit({
            title: `Ship-by · ${card.soNumber}`,
            shipBy: card.shipBy,
            salesOrderId: card.salesOrderId,
          })
        }
        onUploadInvoice={() => void pickInvoice(card)}
      />
    ),
    [beginNativeDispatch, pickInvoice],
  );

  const emptyQueue = (
    <View className="p-4 items-center">
      <Text className="text-sm text-muted text-center mb-3">
        No open POs yet. Confirm customer POs in the inbox — they appear here for dispatch planning.
      </Text>
      <Button
        label="Open PO inbox"
        size="sm"
        variant="secondary"
        onPress={() => router.push('/inventory/inbound-orders' as never)}
      />
    </View>
  );

  const nativeQueueSection = (
    <>
      <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">Open POs</Text>
      {poQueue.length === 0
        ? emptyQueue
        : poQueue.map((card: MailroomPoCard) => (
            <View key={card.salesOrderId} className="mb-2">
              <Card className={`p-3 ${slaBorder(card.sla)}`}>{renderPoCardActions(card)}</Card>
              {card.lines.map((line) => (
                <NativeLineRow
                  key={line.salesOrderLineId}
                  line={line}
                  onPlanLine={() => beginNativeDispatch(card, line)}
                />
              ))}
            </View>
          ))}
      <Text className="text-xs font-semibold text-muted uppercase tracking-wide mt-4 mb-2">
        Dispatch staging
      </Text>
      <StagingColumn rides={staging} />
    </>
  );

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

  const needsReviewStrip =
    needsReview.length > 0 ? (
      <View className="py-3 bg-amber-500/10 border-y border-amber-500/30 -mx-0 mt-3">
        <Text className="text-xs font-semibold text-text mb-2">Needs catalog check (PO inbox)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {needsReview.map((row: (typeof needsReview)[number]) => (
            <Pressable key={row.id} onPress={() => onReviewPo(row.id)}>
              <Card className="p-3 min-w-[200px] border border-amber-500/50">
                <Text className="text-xs font-semibold text-text" numberOfLines={2}>
                  {row.subject || row.fromPhone || row.fromAddress || 'PO'}
                </Text>
                <Text className="text-[10px] text-muted mt-1">{row.status}</Text>
              </Card>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    ) : null;

  return (
    <View className="min-h-[360px]">
      <BusyOverlay visible={busy} />
      {useWebDnD ? (
        <View className="min-h-[360px]">
          <WebDnD
            poQueue={poQueue}
            stagingRides={staging}
            onDragEnd={onDragEnd}
            emptyQueue={emptyQueue}
            slaBorder={slaBorder}
            layout={dndLayout}
            onRefresh={refreshBoard}
          />
        </View>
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

      {needsReviewStrip}
      <DashboardSummary summary={summary} />

      <MailroomDispatchTargetSheet
        visible={nativeTarget != null}
        card={nativeTarget?.card ?? null}
        lineLabel={nativeTarget?.lineLabel}
        stagingRides={staging}
        onClose={() => setNativeTarget(null)}
        onPick={(target) => {
          if (nativeTarget) openDispatchFromNativeTarget(nativeTarget, target);
        }}
      />

      <DispatchSheet open={dispatchOpen} onClose={closeDispatch} preset={dispatchPreset} />
      <ShipByEditModal
        visible={Boolean(shipEdit)}
        onClose={() => setShipEdit(null)}
        title={shipEdit?.title ?? ''}
        shipBy={shipEdit?.shipBy ?? ''}
        salesOrderId={shipEdit?.salesOrderId}
        salesOrderLineId={shipEdit?.salesOrderLineId}
      />
      {invoiceReview ? (
        <ExternalInvoiceMatchModal
          visible
          documentId={invoiceReview.documentId}
          matches={invoiceReview.matches}
          onClose={() => setInvoiceReview(null)}
        />
      ) : null}
    </View>
  );
}