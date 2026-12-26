/**
 * Customer PO inbox — catalog check after AI extract, then confirm as sales order.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, Modal, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Card,
  Badge,
  Button,
  EmptyState,
  LoadingSkeleton,
  BusyOverlay,
  toast,
} from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { InboundPoUploadButtons } from '@/components/inventory/InboundPoUploadButtons';
import { useInboundPoUpload } from '@/hooks/useInboundPoUpload';
import {
  useInboundOrders,
  useInboundOrder,
  useDeleteInboundOrder,
  type InboundOrderMessage,
} from '@/services/inbound-orders.queries';
import { InboundOrderReviewModal } from '@/components/inventory/InboundOrderReviewModal';
import { MailroomWorkflowBusyOverlay } from '@/components/inventory/MailroomWorkflowBusyOverlay';
import {
  INBOUND_INBOX_SUBTITLE,
  INBOUND_INBOX_TITLE,
  inboundChannelLabel,
  inboundStatusLabel,
  inboundErrorNotesForDisplay,
} from '@/utils/inbound-po-labels';
import { confirmThenRun } from '@/utils/confirm';
import { inventorySalesHref } from '@/utils/navigation-paths';
import { handleInboundOrderAccepted } from '@/utils/inbound-po-accept';

function statusColor(status: string): 'warning' | 'success' | 'danger' | 'neutral' {
  if (status === 'NEEDS_REVIEW' || status === 'EXTRACTING' || status === 'RECEIVED') return 'warning';
  if (status === 'ACCEPTED') return 'success';
  if (status === 'FAILED' || status === 'REJECTED') return 'danger';
  return 'neutral';
}

const INBOUND_WORKFLOW_BUSY_MESSAGE = 'Updating PO inbox…';

export default function InboundOrdersScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { review: reviewParam } = useLocalSearchParams<{ review?: string }>();
  const { isPhone } = useViewport();
  const list = useInboundOrders();
  const deleteInbound = useDeleteInboundOrder();
  const [review, setReview] = useState<InboundOrderMessage | null>(null);
  const [inboundWorkflowBusy, setInboundWorkflowBusy] = useState(false);
  const reviewId = typeof reviewParam === 'string' ? reviewParam : null;
  const reviewFetch = useInboundOrder(!review && reviewId ? reviewId : null);

  const rows = useMemo(() => list.data ?? [], [list.data]);

  const openReviewIfNeeded = (row: InboundOrderMessage) => {
    if (row.status !== 'ACCEPTED') setReview(row);
  };

  const { pickUpload, busy: uploadBusy } = useInboundPoUpload({ onUploaded: openReviewIfNeeded });

  const refetchInboundInbox = useCallback(async () => {
    await qc.refetchQueries({ queryKey: ['inbound-orders'] });
  }, [qc]);

  const handleInboundWorkflowTransition = useCallback(
    (phase: 'start' | 'end') => {
      if (phase === 'start') {
        setReview(null);
        setInboundWorkflowBusy(true);
        return;
      }
      void (async () => {
        try {
          await refetchInboundInbox();
        } finally {
          setInboundWorkflowBusy(false);
        }
      })();
    },
    [refetchInboundInbox],
  );

  const confirmDeletePo = useCallback(
    async (item: InboundOrderMessage) => {
      if (item.status === 'ACCEPTED') return false;
      const ok = await confirmThenRun(
        'Delete customer PO?',
        'This removes the PO from the inbox and deletes the linked draft sales order.',
        async () => {
          if (review?.id === item.id) setReview(null);
          setInboundWorkflowBusy(true);
          try {
            await deleteInbound.mutateAsync(item.id);
            toast.success('Customer PO deleted');
            await refetchInboundInbox();
          } finally {
            setInboundWorkflowBusy(false);
          }
        },
      );
      return ok;
    },
    [deleteInbound, review?.id, refetchInboundInbox],
  );

  useEffect(() => {
    if (!reviewId || review) return;
    const fromList = rows.find((r: InboundOrderMessage) => r.id === reviewId);
    const row = fromList ?? reviewFetch.data;
    if (!row) return;
    setReview(row);
    router.replace('/inventory/inbound-orders' as never);
  }, [reviewId, rows, review, reviewFetch.data, router]);

  return (
    <View className="flex-1 bg-surface">
      <BusyOverlay visible={uploadBusy} />
      <View className="px-4 pt-4 pb-2 flex-row items-center justify-between gap-2">
        <View className="flex-1 min-w-0">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>{INBOUND_INBOX_TITLE}</Text>
          <Text className="text-sm text-muted mt-0.5" numberOfLines={3}>
            {INBOUND_INBOX_SUBTITLE}
          </Text>
        </View>
        <View className="items-end gap-2">
          <InboundPoUploadButtons onUpload={pickUpload} label="Upload file" />
          <Text className="text-[10px] text-muted mt-1 text-right max-w-[140px]">
            PDF · image · Excel · CSV
          </Text>
        </View>
      </View>

      {list.isLoading ? (
        <LoadingSkeleton className="mx-4 mt-2 h-24" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="PO inbox is empty"
          description="Upload a PDF, image, or Excel PO here, or connect WhatsApp / email in Settings. After you check catalog lines and confirm, the order moves to Sales."
        />
      ) : (
        <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 48 }}>
          {rows.map((item: InboundOrderMessage) => (
            <View key={item.id} className="px-4 mb-2">
              <Card className="p-4">
                <View className="flex-row items-start justify-between gap-2">
                  <Pressable
                    className="flex-1 min-w-0"
                    onPress={() => {
                      if (item.status === 'ACCEPTED' && item.salesOrderId) {
                        router.push(
                          inventorySalesHref({ tab: 'orders', focus: item.salesOrderId }) as never,
                        );
                        return;
                      }
                      openReviewIfNeeded(item);
                    }}
                  >
                    <View className="flex-row flex-wrap items-center gap-1 mb-0.5">
                      <Badge label={inboundChannelLabel(item.channel)} color="neutral" />
                      {(item.status === 'NEEDS_REVIEW' || item.status === 'FAILED') && (
                        <Badge
                          label={item.salesOrder?.soNumber ? 'Draft sales order' : 'Map items to start order'}
                          color="warning"
                        />
                      )}
                    </View>
                    <Text className="text-sm font-semibold text-text" numberOfLines={1}>
                      {item.subject || item.fromPhone || item.fromAddress || 'Customer PO'}
                    </Text>
                    <Text className="text-xs text-muted mt-0.5">
                      {new Date(item.receivedAt).toLocaleString('en-IN')}
                      {item.salesOrder?.soNumber ? ` · ${item.salesOrder.soNumber}` : ''}
                      {item.status === 'ACCEPTED' && item.salesOrder?.soNumber
                        ? ` · ${item.salesOrder.status}`
                        : ''}
                    </Text>
                    {inboundErrorNotesForDisplay(item.errorNotes) ? (
                      <Text className="text-xs text-danger mt-1" numberOfLines={3}>
                        {inboundErrorNotesForDisplay(item.errorNotes)}
                      </Text>
                    ) : null}
                  </Pressable>
                  <View className="items-end gap-2">
                    <Badge label={inboundStatusLabel(item.status)} color={statusColor(item.status)} />
                    {item.status === 'ACCEPTED' && item.salesOrderId ? (
                      <Button
                        label="Sales order"
                        size="sm"
                        variant="secondary"
                        onPress={() =>
                          router.push(
                            inventorySalesHref({ tab: 'orders', focus: item.salesOrderId! }) as never,
                          )
                        }
                      />
                    ) : null}
                    {item.status !== 'ACCEPTED' ? (
                      <Pressable
                        onPress={() => void confirmDeletePo(item)}
                        hitSlop={8}
                        accessibilityLabel="Delete PO from inbox"
                      >
                        <Ionicons name="trash-outline" size={20} color="#b91c1c" />
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              </Card>
            </View>
          ))}
        </ScrollView>
      )}

      <InboundOrderReviewModal
        message={review}
        onClose={() => setReview(null)}
        onMailroomWorkflowTransition={(phase) => handleInboundWorkflowTransition(phase)}
        onAccepted={(salesOrderId, soNumber) => {
          handleInboundOrderAccepted(router, salesOrderId, soNumber);
        }}
        onRejected={() => {
          toast.success('PO ignored');
        }}
        onDelete={review ? () => void confirmDeletePo(review) : undefined}
      />

      {Platform.OS === 'web' ? (
        <MailroomWorkflowBusyOverlay visible={inboundWorkflowBusy} message={INBOUND_WORKFLOW_BUSY_MESSAGE} />
      ) : (
        <Modal transparent visible={inboundWorkflowBusy} animationType="fade" statusBarTranslucent>
          <MailroomWorkflowBusyOverlay visible={inboundWorkflowBusy} message={INBOUND_WORKFLOW_BUSY_MESSAGE} />
        </Modal>
      )}
    </View>
  );
}
