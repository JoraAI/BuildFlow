/**
 * Enterprise IM — PO mailroom board (queue vs draft ride staging).
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { Card, Button, LoadingSkeleton, Badge, BusyOverlay, useBusy } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useMailroomBoard,
  useUploadExternalInvoice,
  type MailroomPoCard,
  type MailroomStagingRide,
} from '@/services/inbound-orders.queries';
import { inboundChannelLabel } from '@/utils/inbound-po-labels';
import { DispatchSheet, type DispatchSheetPreset } from '@/components/inventory/DispatchSheet';
import { ShipByEditModal } from '@/components/inventory/ShipByEditModal';
import { ExternalInvoiceMatchModal } from '@/components/inventory/ExternalInvoiceMatchModal';
import { readInboundPoFileAsBase64 } from '@/hooks/useInboundPoUpload';
import { rideDisplayName } from '@/utils/ride-display';

const MAILROOM_DISPATCH_DROP_ID = 'dispatch-staging';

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

type BoardProps = {
  onReviewPo: (inboundId: string) => void;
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
}: {
  card: MailroomPoCard;
  onMoveDispatch: () => void;
  onEditShipBy: () => void;
  onUploadInvoice: () => void;
}) {
  const badge = slaBadge(card.sla);
  const poLabel = card.externalPoNumber ? `PO ${card.externalPoNumber}` : card.soNumber;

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
        <Ionicons name="reorder-three-outline" size={22} color="#94a3b8" accessibilityLabel="Drag handle" />
      ) : null}
    </View>
    <View className="flex-row flex-wrap gap-2 mt-3">
      <Button label="Move to dispatch" size="sm" variant="accent" onPress={onMoveDispatch} />
      <Button label="Edit ship-by" size="sm" variant="secondary" onPress={onEditShipBy} />
      <Button label="Upload invoice" size="sm" variant="secondary" onPress={onUploadInvoice} />
    </View>
  </>
  );
}

function StagingColumn({ rides }: { rides: MailroomStagingRide[] }) {
  if (rides.length === 0) {
    return (
      <Text className="text-sm text-muted p-3 border border-dashed border-border rounded-xl">
        Drag a PO here or use Move to dispatch. Lines stay on draft rides until you start the ride on the trip board.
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

export function PoMailroomBoard({ onReviewPo }: BoardProps) {
  const { isPhone, isDesktop } = useViewport();
  const board = useMailroomBoard();
  const uploadInvoice = useUploadExternalInvoice();
  const qc = useQueryClient();
  const { busy, run } = useBusy();

  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchPreset, setDispatchPreset] = useState<DispatchSheetPreset | null>(null);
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

  const onDragEnd = useMemo(() => {
    if (Platform.OS !== 'web') return undefined;
    return (result: { destination?: { droppableId: string } | null; draggableId: string }) => {
      if (!result.destination || result.destination.droppableId !== MAILROOM_DISPATCH_DROP_ID) return;
      const card = poQueue.find((c: MailroomPoCard) => c.salesOrderId === result.draggableId);
      if (!card) return;
      openDispatch({ salesOrderId: card.salesOrderId });
    };
  }, [poQueue, openDispatch]);

  const WebDnD =
    Platform.OS === 'web'
      ? (require('./PoMailroomBoardDnd.web') as typeof import('./PoMailroomBoardDnd.web'))
          .PoMailroomBoardWebDnD
      : null;

  const twoCol = isDesktop && !isPhone;

  const renderPoCard = useCallback(
    (card: MailroomPoCard) => (
      <PoCardContent
        card={card}
        onMoveDispatch={() => openDispatch({ salesOrderId: card.salesOrderId })}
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
    [openDispatch, pickInvoice],
  );

  const emptyQueue = (
    <Text className="text-sm text-muted p-3">No open POs — confirm inbound orders to see them here.</Text>
  );

  if (board.isLoading) {
    return <LoadingSkeleton className="mx-4 mt-2 h-48" />;
  }

  if (board.isError) {
    return (
      <Text className="text-sm text-danger px-4 py-3">
        Could not load mailroom board. Pull to refresh or switch to List view.
      </Text>
    );
  }

  return (
    <View className="flex-1">
      <BusyOverlay visible={busy} />
      {summary ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          className="px-4 mb-2"
          contentContainerStyle={{ gap: 8, paddingRight: 16 }}
        >
          <SummaryCard label="POs to ship" value={summary.poCount} />
          <SummaryCard label="Open lines" value={summary.openLineCount} />
          <SummaryCard label="Overdue" value={summary.overdueLineCount} tone="danger" />
          <SummaryCard label="Due ≤24h" value={summary.dueSoonCount} tone="warning" />
        </ScrollView>
      ) : null}

      {needsReview.length > 0 ? (
        <View className="px-4 mb-3">
          <Text className="text-xs font-semibold text-muted mb-1">Needs catalog check</Text>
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
      ) : null}

      {twoCol && WebDnD ? (
        <WebDnD
          poQueue={poQueue}
          onDragEnd={onDragEnd}
          renderPoCard={renderPoCard}
          emptyQueue={emptyQueue}
          slaBorder={slaBorder}
          stagingColumn={<StagingColumn rides={staging} />}
        />
      ) : (
        <ScrollView className="flex-1 px-4" contentContainerStyle={{ paddingBottom: 48 }}>
          <Text className="text-xs font-semibold text-muted mb-2">PO queue</Text>
          {poQueue.length === 0
            ? emptyQueue
            : poQueue.map((card: MailroomPoCard) => (
                <Card key={card.salesOrderId} className={`p-3 mb-2 ${slaBorder(card.sla)}`}>
                  {renderPoCard(card)}
                </Card>
              ))}
          <Text className="text-xs font-semibold text-muted mt-4 mb-2">Dispatch staging</Text>
          <StagingColumn rides={staging} />
        </ScrollView>
      )}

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
