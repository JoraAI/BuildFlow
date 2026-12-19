/**
 * Customer PO inbox — catalog check after AI extract, then confirm as sales order.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Card,
  Badge,
  Button,
  EmptyState,
  LoadingSkeleton,
  BusyOverlay,
  useBusy,
  toast,
} from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { InboundPoUploadButtons } from '@/components/inventory/InboundPoUploadButtons';
import { useInboundPoUpload } from '@/hooks/useInboundPoUpload';
import {
  useInboundOrders,
  useInboundOrder,
  useAcceptInboundOrder,
  useRejectInboundOrder,
  useDeleteInboundOrder,
  usePatchInboundOrder,
  type InboundOrderMessage,
  type InboundOrderLine,
  type InboundOrderExtract,
} from '@/services/inbound-orders.queries';
import { InboundPoLineMapper } from '@/components/inventory/InboundPoLineMapper';
import { InboundPoAddMasterModal } from '@/components/inventory/InboundPoAddMasterModal';
import {
  INBOUND_INBOX_SUBTITLE,
  INBOUND_INBOX_TITLE,
  inboundChannelLabel,
  inboundStatusLabel,
  inboundErrorNotesForDisplay,
} from '@/utils/inbound-po-labels';
import { confirmThenRun } from '@/utils/confirm';
import { inventorySalesHref } from '@/utils/navigation-paths';
import { ApiError } from '@/lib/api-client';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';
import { PoMailroomBoard } from '@/components/inventory/PoMailroomBoard';

function statusColor(status: string): 'warning' | 'success' | 'danger' | 'neutral' {
  if (status === 'NEEDS_REVIEW' || status === 'EXTRACTING' || status === 'RECEIVED') return 'warning';
  if (status === 'ACCEPTED') return 'success';
  if (status === 'FAILED' || status === 'REJECTED') return 'danger';
  return 'neutral';
}

export default function InboundOrdersScreen() {
  const router = useRouter();
  const { review: reviewParam } = useLocalSearchParams<{ review?: string }>();
  const { isPhone } = useViewport();
  const enterpriseBoard = isEnterpriseImSurface();
  const [viewMode, setViewMode] = useState<'board' | 'list'>(enterpriseBoard ? 'board' : 'list');
  const list = useInboundOrders();
  const accept = useAcceptInboundOrder();
  const reject = useRejectInboundOrder();
  const deleteInbound = useDeleteInboundOrder();
  const [review, setReview] = useState<InboundOrderMessage | null>(null);
  const reviewId = typeof reviewParam === 'string' ? reviewParam : null;
  const reviewFetch = useInboundOrder(!review && reviewId ? reviewId : null);

  const rows = useMemo(() => list.data ?? [], [list.data]);

  const openReviewIfNeeded = (row: InboundOrderMessage) => {
    if (row.status !== 'ACCEPTED') setReview(row);
  };

  const { pickUpload, busy: uploadBusy } = useInboundPoUpload({ onUploaded: openReviewIfNeeded });

  const confirmDeletePo = useCallback(
    async (item: InboundOrderMessage) => {
      if (item.status === 'ACCEPTED') return false;
      const ok = await confirmThenRun(
        'Delete customer PO?',
        'This removes the PO from the inbox and deletes the linked draft sales order.',
        async () => {
          await deleteInbound.mutateAsync(item.id);
          if (review?.id === item.id) setReview(null);
          toast.success('Customer PO deleted');
        },
      );
      return ok;
    },
    [deleteInbound, review?.id],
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
          {enterpriseBoard ? (
            <View className="flex-row rounded-lg border border-border overflow-hidden">
              <Pressable
                onPress={() => setViewMode('board')}
                className={`px-3 py-1.5 ${viewMode === 'board' ? 'bg-primary' : 'bg-card'}`}
              >
                <Text className={`text-xs font-semibold ${viewMode === 'board' ? 'text-white' : 'text-text'}`}>
                  Board
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setViewMode('list')}
                className={`px-3 py-1.5 ${viewMode === 'list' ? 'bg-primary' : 'bg-card'}`}
              >
                <Text className={`text-xs font-semibold ${viewMode === 'list' ? 'text-white' : 'text-text'}`}>
                  List
                </Text>
              </Pressable>
            </View>
          ) : null}
          <InboundPoUploadButtons onUpload={pickUpload} label="Upload file" />
          <Text className="text-[10px] text-muted mt-1 text-right max-w-[140px]">
            PDF · image · Excel · CSV
          </Text>
        </View>
      </View>

      {enterpriseBoard && viewMode === 'board' ? (
        <View className="flex-1 min-h-0">
          <PoMailroomBoard
            onReviewPo={(inboundId) => {
              const row = rows.find((r: InboundOrderMessage) => r.id === inboundId);
              if (row) openReviewIfNeeded(row);
              else router.push(`/inventory/inbound-orders?review=${inboundId}` as never);
            }}
          />
        </View>
      ) : null}

      {viewMode === 'list' && list.isLoading ? (
        <LoadingSkeleton className="mx-4 mt-2 h-24" />
      ) : viewMode === 'list' && rows.length === 0 ? (
        <EmptyState
          title="PO inbox is empty"
          description="Upload a PDF, image, or Excel PO here, or connect WhatsApp / email in Settings. After you check catalog lines and confirm, the order moves to Sales."
        />
      ) : viewMode === 'list' ? (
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
      ) : null}

      {review ? (
        <ReviewModal
          message={review}
          onClose={() => setReview(null)}
          onAccepted={(salesOrderId, soNumber) => {
            setReview(null);
            toast.success(
              soNumber ? `Sales order ${soNumber} confirmed` : 'Sales order confirmed',
            );
            if (salesOrderId) {
              router.push(
                inventorySalesHref({ tab: 'orders', focus: salesOrderId }) as never,
              );
            }
          }}
          onRejected={() => {
            setReview(null);
            toast.success('PO ignored');
          }}
          accept={accept}
          reject={reject}
          onDelete={() => void confirmDeletePo(review)}
        />
      ) : null}
    </View>
  );
}

function ReviewModal({
  message,
  onClose,
  onAccepted,
  onRejected,
  accept,
  reject,
  onDelete,
}: {
  message: InboundOrderMessage;
  onClose: () => void;
  onAccepted: (salesOrderId?: string | null, soNumber?: string) => void;
  onRejected: () => void;
  accept: ReturnType<typeof useAcceptInboundOrder>;
  reject: ReturnType<typeof useRejectInboundOrder>;
  onDelete: () => void;
}) {
  const { isPhone, isTablet, isDesktop } = useViewport();
  const wideModal = isTablet || isDesktop;
  const { busy, run } = useBusy();
  const patch = usePatchInboundOrder(message.id);
  const live = useInboundOrder(message.id);
  const displayMessage = live.data ?? message;
  const extract = (displayMessage.extractJson ?? { lines: [] }) as InboundOrderExtract;
  const [customerName, setCustomerName] = useState(extract.customerName ?? '');
  const [lines, setLines] = useState<InboundOrderLine[]>(extract.lines ?? []);
  const [createQueue, setCreateQueue] = useState<number[] | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState(false);

  useEffect(() => {
    const e = (message.extractJson ?? { lines: [] }) as InboundOrderExtract;
    setCustomerName(e.customerName ?? '');
    setLines(e.lines ?? []);
    setCreateQueue(null);
    setPendingConfirm(false);
  }, [displayMessage.id, displayMessage.extractJson]);

  useEffect(() => {
    if (displayMessage.status === 'ACCEPTED') onClose();
  }, [displayMessage.status, displayMessage.id, onClose]);

  const editable = displayMessage.status === 'NEEDS_REVIEW' || displayMessage.status === 'FAILED';

  const extractionLabel = (() => {
    const m = extract.extractionMeta?.method;
    if (m === 'vision' || m === 'vision+text') return 'Analyzed with vision';
    if (m === 'text') return 'Text extract';
    return null;
  })();

  const finalizeConfirm = async (lineSnapshot: InboundOrderLine[]) => {
    await run(async () => {
      const kept = lineSnapshot.filter((l) => l.keep !== false);
      if (kept.length === 0) {
        toast.error('Add at least one line or drop all lines.');
        return;
      }
      const unmapped = kept.filter((l) => !l.resourceId);
      if (unmapped.length > 0) {
        const indices = lineSnapshot
          .map((l, i) => ({ l, i }))
          .filter(({ l }) => l.keep !== false && !l.resourceId)
          .map(({ i }) => i);
        setCreateQueue(indices);
        setPendingConfirm(true);
        return;
      }
      if (editable) {
        await patch.mutateAsync({
          customerName: customerName.trim() || 'Unknown customer',
          customerPhone: extract.customerPhone,
          customerEmail: extract.customerEmail,
          customerGstin: extract.customerGstin,
          customerId: extract.customerId,
          externalPoNumber: extract.externalPoNumber,
          orderDate: extract.orderDate,
          expectedDelivery: extract.expectedDelivery,
          notes: extract.notes,
          lines: lineSnapshot,
        });
      }
      try {
        const accepted = await accept.mutateAsync(displayMessage.id);
        onAccepted(accepted.salesOrderId, accepted.salesOrder?.soNumber);
      } catch (e) {
        const msg =
          e instanceof ApiError
            ? e.message
            : e instanceof Error
              ? e.message
              : 'Could not confirm sales order';
        toast.error(msg);
      }
    });
  };

  const saveAndConfirm = () => void finalizeConfirm(lines);

  const activeCreateIdx = createQueue && createQueue.length > 0 ? createQueue[0] : null;
  const activeCreateLine = activeCreateIdx != null ? lines[activeCreateIdx] : null;

  const advanceCreateQueue = (nextLines: InboundOrderLine[]) => {
    if (!createQueue || createQueue.length === 0) return;
    const [, ...rest] = createQueue;
    if (rest.length > 0) {
      setCreateQueue(rest);
      setLines(nextLines);
      return;
    }
    setCreateQueue(null);
    if (pendingConfirm) {
      setPendingConfirm(false);
      void finalizeConfirm(nextLines);
    }
  };

  return (
    <Modal visible transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={busy ? undefined : onClose}>
      <Pressable
        className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
        onPress={busy ? undefined : onClose}
      >
        <Pressable
          className={`bg-card ${isPhone ? 'rounded-t-2xl max-h-[92%] w-full' : `rounded-2xl w-full ${wideModal ? 'max-w-6xl' : 'max-w-3xl'} max-h-[90vh]`} flex flex-col`}
          onPress={(e) => e.stopPropagation()}
          style={isPhone ? undefined : { minHeight: 480, maxHeight: '90%' }}
        >
          <BusyOverlay visible={busy} />
          <View className="px-4 pt-4 pb-2 flex-row items-center justify-between shrink-0">
            <Text className="text-lg font-bold text-text">Check customer PO</Text>
            <Badge
              label={inboundStatusLabel(displayMessage.status)}
              color={statusColor(displayMessage.status)}
            />
          </View>
          <ScrollView
            className="px-4 flex-1"
            contentContainerStyle={{ paddingBottom: 24, flexGrow: 1 }}
            nestedScrollEnabled
          >
            <Text className="text-xs text-muted mb-2">
              {inboundChannelLabel(message.channel)} · {message.fromPhone || message.fromAddress || '—'}
              {extractionLabel ? ` · ${extractionLabel}` : ''}
            </Text>
            {message.salesOrder?.soNumber ? (
              <Text className="text-xs text-muted mb-2">
                Linked draft: {message.salesOrder.soNumber} (confirmed here creates the live sales order)
              </Text>
            ) : null}
            {inboundErrorNotesForDisplay(message.errorNotes) ? (
              <View className="bg-danger/10 border border-danger/30 rounded-lg p-3 mb-3">
                <Text className="text-xs text-danger">{inboundErrorNotesForDisplay(message.errorNotes)}</Text>
              </View>
            ) : null}
            <Text className="text-xs font-semibold text-muted mb-1">Customer</Text>
            <TextInput
              className="border border-border rounded-lg px-3 py-2 text-text mb-3"
              value={customerName}
              editable={editable}
              onChangeText={setCustomerName}
              placeholder="Customer name"
            />
            <Text className="text-xs font-semibold text-muted mb-2">Map PO lines to stock</Text>
            {editable ? (
              <InboundPoLineMapper
                key={message.id}
                lines={lines}
                setLines={setLines}
                editable
              />
            ) : (
              lines.map((line, idx) => (
                <Card key={`${line.description}-${idx}`} className="p-3 mb-2">
                  <Text className="text-sm font-semibold text-text">{line.description}</Text>
                  <Text className="text-xs text-muted mt-0.5">
                    Qty {line.quantity}
                    {line.unit ? ` ${line.unit}` : ''} · {line.resourceName || 'Unmapped'}
                  </Text>
                </Card>
              ))
            )}
            <View className="gap-2 mt-2">
              {editable ? (
                <>
                  <Button label="Confirm as sales order" variant="accent" onPress={() => void saveAndConfirm()} />
                  <Button
                    label="Ignore this PO"
                    variant="secondary"
                    onPress={() => {
                      void run(async () => {
                        await reject.mutateAsync(displayMessage.id);
                        onRejected();
                      });
                    }}
                  />
                </>
              ) : (
                <Button label="Close" variant="secondary" onPress={onClose} />
              )}
              {displayMessage.status !== 'ACCEPTED' ? (
                <Button label="Delete from inbox" variant="secondary" onPress={onDelete} />
              ) : null}
            </View>
          </ScrollView>
          <InboundPoAddMasterModal
            visible={activeCreateIdx != null}
            line={activeCreateLine}
            onCreated={(resourceId, resourceName) => {
              if (activeCreateIdx == null) return;
              const next = lines.map((l, i) =>
                i === activeCreateIdx
                  ? {
                      ...l,
                      resourceId,
                      resourceName,
                      keep: true,
                      unmatchedReason: null,
                    }
                  : l,
              );
              setLines(next);
              advanceCreateQueue(next);
            }}
            onSkipDrop={() => {
              if (activeCreateIdx == null) return;
              const next = lines.map((l, i) =>
                i === activeCreateIdx
                  ? { ...l, resourceId: null, resourceName: null, keep: false }
                  : l,
              );
              setLines(next);
              advanceCreateQueue(next);
            }}
            onCancel={() => {
              setCreateQueue(null);
              setPendingConfirm(false);
            }}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}
