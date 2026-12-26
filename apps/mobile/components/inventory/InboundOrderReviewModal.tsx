/**
 * PO inbox catalog check — shared by PO inbox and mailroom drag-to-Open.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView, TextInput } from 'react-native';
import {
  Badge,
  Button,
  Card,
  BusyOverlay,
  useBusy,
  toast,
} from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useInboundOrder,
  useAcceptInboundOrder,
  useRejectInboundOrder,
  usePatchInboundOrder,
  type InboundOrderMessage,
  type InboundOrderLine,
  type InboundOrderExtract,
} from '@/services/inbound-orders.queries';
import { InboundPoLineMapper } from '@/components/inventory/InboundPoLineMapper';
import { InboundPoAddMasterModal } from '@/components/inventory/InboundPoAddMasterModal';
import {
  inboundChannelLabel,
  inboundStatusLabel,
  inboundErrorNotesForDisplay,
} from '@/utils/inbound-po-labels';
import { ApiError } from '@/lib/api-client';
import { fetchResourceOrNull } from '@/services/estimate.queries';

function staleCatalogConfirmMessage(): string {
  return 'One or more lines link to catalogue items that are missing. Tap each line, pick the correct stock item (checkmark), then confirm again.';
}

async function findStaleMappedLine(lines: InboundOrderLine[]): Promise<InboundOrderLine | null> {
  for (const line of lines) {
    if (line.keep === false || !line.resourceId) continue;
    const resource = await fetchResourceOrNull(line.resourceId);
    if (!resource) return line;
  }
  return null;
}

function statusColor(status: string): 'warning' | 'success' | 'danger' | 'neutral' {
  if (status === 'NEEDS_REVIEW' || status === 'EXTRACTING' || status === 'RECEIVED') return 'warning';
  if (status === 'ACCEPTED') return 'success';
  if (status === 'FAILED' || status === 'REJECTED') return 'danger';
  return 'neutral';
}

function isProcessingStatus(status: string): boolean {
  return status === 'EXTRACTING' || status === 'RECEIVED';
}

export type InboundMailroomWorkflowTransition = 'accept' | 'reject';

export type InboundOrderReviewModalProps = {
  message: InboundOrderMessage | null;
  onClose: () => void;
  onAccepted: (salesOrderId?: string | null, soNumber?: string) => void;
  onRejected?: () => void;
  onDelete?: () => void;
  /** When set (mailroom board), parent shows full-screen workflow overlay during accept/reject API work. */
  onMailroomWorkflowTransition?: (
    phase: 'start' | 'end',
    context: InboundMailroomWorkflowTransition,
    opts?: { succeeded?: boolean },
  ) => void;
};

export function InboundOrderReviewModal({
  message,
  onClose,
  onAccepted,
  onRejected,
  onDelete,
  onMailroomWorkflowTransition,
}: InboundOrderReviewModalProps) {
  const visible = message != null;
  const { isPhone, isTablet, isDesktop } = useViewport();
  const wideModal = isTablet || isDesktop;
  const { busy, run } = useBusy();
  const accept = useAcceptInboundOrder();
  const reject = useRejectInboundOrder();
  const messageId = message?.id ?? '';
  const patch = usePatchInboundOrder(messageId);
  const live = useInboundOrder(visible && messageId ? messageId : null);
  const displayMessage = live.data ?? message;
  const extract = ((displayMessage?.extractJson ?? { lines: [] }) as InboundOrderExtract) ?? { lines: [] };
  const [customerName, setCustomerName] = useState(extract.customerName ?? '');
  const [lines, setLines] = useState<InboundOrderLine[]>(extract.lines ?? []);
  const [createQueue, setCreateQueue] = useState<number[] | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState(false);
  const linesDirtyRef = useRef(false);

  const serverExtractSeed = useMemo(() => {
    if (!displayMessage) return '';
    const e = (displayMessage.extractJson ?? { lines: [] }) as InboundOrderExtract;
    const lines = e.lines ?? [];
    const lineSig = lines
      .map((l) => `${l.description}\t${l.quantity}\t${l.resourceId ?? ''}`)
      .join('\n');
    return `${displayMessage.id}|${displayMessage.status}|${e.customerName ?? ''}|${lineSig}`;
  }, [displayMessage]);

  useEffect(() => {
    if (!displayMessage) return;
    if (linesDirtyRef.current) return;
    const e = (displayMessage.extractJson ?? { lines: [] }) as InboundOrderExtract;
    setCustomerName(e.customerName ?? '');
    setLines(e.lines ?? []);
    setCreateQueue(null);
    setPendingConfirm(false);
  }, [serverExtractSeed]);

  const setLinesFromMapper: React.Dispatch<React.SetStateAction<InboundOrderLine[]>> = (action) => {
    linesDirtyRef.current = true;
    setLines(action);
  };

  useEffect(() => {
    if (!message?.id) return;
    linesDirtyRef.current = false;
  }, [message?.id]);

  useEffect(() => {
    if (displayMessage?.status === 'ACCEPTED') onClose();
  }, [displayMessage?.status, displayMessage?.id, onClose]);

  if (!visible || !displayMessage || !message) return null;

  const editable = displayMessage.status === 'NEEDS_REVIEW' || displayMessage.status === 'FAILED';
  const processing = isProcessingStatus(displayMessage.status);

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
      const staleLine = await findStaleMappedLine(kept);
      if (staleLine) {
        toast.error(
          `"${staleLine.description}" links to a missing catalogue item. Tap the line and re-pick from stock.`,
        );
        return;
      }
      const mailroomTransition = onMailroomWorkflowTransition != null;
      if (mailroomTransition) onMailroomWorkflowTransition('start', 'accept');
      let acceptOk = false;
      try {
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
        const accepted = await accept.mutateAsync(displayMessage.id);
        acceptOk = true;
        onAccepted(accepted.salesOrderId, accepted.salesOrder?.soNumber);
      } catch (e) {
        const msg =
          e instanceof ApiError
            ? e.message === 'Resource not found' ||
              /unknown catalog item/i.test(e.message)
              ? staleCatalogConfirmMessage()
              : e.message
            : e instanceof Error
              ? e.message
              : 'Could not confirm sales order';
        toast.error(msg);
      } finally {
        if (mailroomTransition) onMailroomWorkflowTransition('end', 'accept', { succeeded: acceptOk });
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
      setLinesFromMapper(nextLines);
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
              {inboundChannelLabel(message.channel)} ·{' '}
              {message.fromPhone || message.fromAddress || message.subject?.trim() || 'Unknown sender'}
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
            {processing ? (
              <View className="bg-amber-500/10 border border-amber-500/40 rounded-lg p-4 mb-3">
                <Text className="text-sm font-semibold text-text">Still reading this PO</Text>
                <Text className="text-xs text-muted mt-1 leading-4">
                  Extract is in progress. This screen updates automatically; when status is Ready to check, map lines
                  and confirm to move the PO to Open POs on the mailroom board. Dispatch proof on the board uses the
                  same AI read as uploads here.
                </Text>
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
                setLines={setLinesFromMapper}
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
                        const mailroomTransition = onMailroomWorkflowTransition != null;
                        if (mailroomTransition) onMailroomWorkflowTransition('start', 'reject');
                        try {
                          await reject.mutateAsync(displayMessage.id);
                          onRejected?.();
                        } finally {
                          if (mailroomTransition) onMailroomWorkflowTransition('end', 'reject');
                        }
                      });
                    }}
                  />
                </>
              ) : (
                <Button label="Close" variant="secondary" onPress={onClose} />
              )}
              {displayMessage.status !== 'ACCEPTED' && onDelete ? (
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
              setLinesFromMapper(next);
              advanceCreateQueue(next);
            }}
            onSkipDrop={() => {
              if (activeCreateIdx == null) return;
              const next = lines.map((l, i) =>
                i === activeCreateIdx
                  ? { ...l, resourceId: null, resourceName: null, keep: false }
                  : l,
              );
              setLinesFromMapper(next);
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