/**
 * Customer PO inbox — catalog check after AI extract, then confirm as sales order.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView, TextInput } from 'react-native';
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
  usePatchInboundOrder,
  type InboundOrderMessage,
  type InboundOrderLine,
  type InboundOrderExtract,
} from '@/services/inbound-orders.queries';
import { useResources, type Resource } from '@/services/estimate.queries';
import {
  INBOUND_INBOX_SUBTITLE,
  INBOUND_INBOX_TITLE,
  inboundChannelLabel,
  inboundStatusLabel,
} from '@/utils/inbound-po-labels';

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
  const list = useInboundOrders();
  const accept = useAcceptInboundOrder();
  const reject = useRejectInboundOrder();
  const [review, setReview] = useState<InboundOrderMessage | null>(null);
  const reviewId = typeof reviewParam === 'string' ? reviewParam : null;
  const reviewFetch = useInboundOrder(!review && reviewId ? reviewId : null);

  const rows = useMemo(() => list.data ?? [], [list.data]);

  const openReviewIfNeeded = (row: InboundOrderMessage) => {
    if (row.status === 'NEEDS_REVIEW' || row.status === 'FAILED') setReview(row);
  };

  const { pickUpload, busy: uploadBusy } = useInboundPoUpload({ onUploaded: openReviewIfNeeded });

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
        <View className="items-end">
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
            <Pressable key={item.id} onPress={() => setReview(item)} className="px-4 mb-2">
              <Card className="p-4">
                <View className="flex-row items-start justify-between gap-2">
                  <View className="flex-1 min-w-0">
                    <View className="flex-row flex-wrap items-center gap-1 mb-0.5">
                      <Badge label={inboundChannelLabel(item.channel)} color="neutral" />
                      {(item.status === 'NEEDS_REVIEW' || item.status === 'FAILED') && (
                        <Badge label="Draft sales order" color="warning" />
                      )}
                    </View>
                    <Text className="text-sm font-semibold text-text" numberOfLines={1}>
                      {item.subject || item.fromPhone || item.fromAddress || 'Customer PO'}
                    </Text>
                    <Text className="text-xs text-muted mt-0.5">
                      {new Date(item.receivedAt).toLocaleString('en-IN')}
                      {item.salesOrder?.soNumber ? ` · ${item.salesOrder.soNumber}` : ''}
                    </Text>
                    {item.errorNotes ? (
                      <Text className="text-xs text-danger mt-1" numberOfLines={2}>
                        {item.errorNotes}
                      </Text>
                    ) : null}
                  </View>
                  <Badge label={inboundStatusLabel(item.status)} color={statusColor(item.status)} />
                </View>
              </Card>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {review ? (
        <ReviewModal
          message={review}
          onClose={() => setReview(null)}
          onAccepted={() => {
            setReview(null);
            toast.success('Sales order confirmed — see Sales → Orders');
          }}
          onRejected={() => {
            setReview(null);
            toast.success('PO ignored');
          }}
          accept={accept}
          reject={reject}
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
}: {
  message: InboundOrderMessage;
  onClose: () => void;
  onAccepted: () => void;
  onRejected: () => void;
  accept: ReturnType<typeof useAcceptInboundOrder>;
  reject: ReturnType<typeof useRejectInboundOrder>;
}) {
  const { isPhone } = useViewport();
  const { busy, run } = useBusy();
  const resourcesQ = useResources();
  const patch = usePatchInboundOrder(message.id);
  const extract = (message.extractJson ?? { lines: [] }) as InboundOrderExtract;
  const [customerName, setCustomerName] = useState(extract.customerName ?? '');
  const [lines, setLines] = useState<InboundOrderLine[]>(extract.lines ?? []);

  useEffect(() => {
    const e = (message.extractJson ?? { lines: [] }) as InboundOrderExtract;
    setCustomerName(e.customerName ?? '');
    setLines(e.lines ?? []);
  }, [message.id, message.extractJson]);

  const catalog = resourcesQ.data?.data ?? [];
  const [catalogSearch, setCatalogSearch] = useState('');
  const editable = message.status === 'NEEDS_REVIEW' || message.status === 'FAILED';

  const extractionLabel = (() => {
    const m = extract.extractionMeta?.method;
    if (m === 'vision' || m === 'vision+text') return 'Analyzed with vision';
    if (m === 'text') return 'Text extract';
    return null;
  })();

  const saveAndConfirm = async () => {
    await run(async () => {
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
          lines,
        });
      }
      await accept.mutateAsync(message.id);
      onAccepted();
    });
  };

  return (
    <Modal visible transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={busy ? undefined : onClose}>
      <Pressable
        className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
        onPress={busy ? undefined : onClose}
      >
        <Pressable
          className={`bg-card ${isPhone ? 'rounded-t-2xl max-h-[92%]' : 'rounded-2xl w-full max-w-2xl max-h-[90%]'}`}
          onPress={(e) => e.stopPropagation()}
        >
          <BusyOverlay visible={busy} />
          <View className="px-4 pt-4 pb-2 flex-row items-center justify-between">
            <Text className="text-lg font-bold text-text">Check customer PO</Text>
            <Badge label={inboundStatusLabel(message.status)} color={statusColor(message.status)} />
          </View>
          <ScrollView className="px-4" contentContainerStyle={{ paddingBottom: 24 }}>
            <Text className="text-xs text-muted mb-2">
              {inboundChannelLabel(message.channel)} · {message.fromPhone || message.fromAddress || '—'}
              {extractionLabel ? ` · ${extractionLabel}` : ''}
            </Text>
            {message.salesOrder?.soNumber ? (
              <Text className="text-xs text-muted mb-2">
                Linked draft: {message.salesOrder.soNumber} (confirmed here creates the live sales order)
              </Text>
            ) : null}
            {message.errorNotes ? <Text className="text-xs text-danger mb-2">{message.errorNotes}</Text> : null}
            <Text className="text-xs font-semibold text-muted mb-1">Customer</Text>
            <TextInput
              className="border border-border rounded-lg px-3 py-2 text-text mb-3"
              value={customerName}
              editable={editable}
              onChangeText={setCustomerName}
              placeholder="Customer name"
            />
            <Text className="text-xs font-semibold text-muted mb-2">Lines</Text>
            {editable ? (
              <TextInput
                className="border border-border rounded-lg px-3 py-2 text-text mb-3 text-sm"
                value={catalogSearch}
                onChangeText={setCatalogSearch}
                placeholder="Search catalog to map lines"
              />
            ) : null}
            {lines.map((line, idx) => {
              const q = catalogSearch.trim().toLowerCase();
              const suggestedIds = new Set((line.catalogCandidates ?? []).map((c) => c.id));
              const suggested = (line.catalogCandidates ?? [])
                .map((c) => catalog.find((r: Resource) => r.id === c.id))
                .filter(Boolean) as Resource[];
              const searchHits = q
                ? catalog
                    .filter(
                      (r: Resource) =>
                        r.name.toLowerCase().includes(q) || (r.sku ?? '').toLowerCase().includes(q),
                    )
                    .slice(0, 24)
                : catalog.slice(0, 24);
              const pickerIds = new Set<string>();
              const pickerItems: Resource[] = [];
              for (const r of suggested) {
                if (!pickerIds.has(r.id)) {
                  pickerIds.add(r.id);
                  pickerItems.push(r);
                }
              }
              for (const r of searchHits) {
                if (!pickerIds.has(r.id)) {
                  pickerIds.add(r.id);
                  pickerItems.push(r);
                }
              }

              const lineBadges: { label: string; color: 'warning' | 'danger' | 'neutral' }[] = [];
              if (!line.resourceId && line.keep !== false) {
                if (line.unmatchedReason?.startsWith('Ambiguous')) {
                  lineBadges.push({ label: 'Ambiguous', color: 'warning' });
                } else {
                  lineBadges.push({ label: 'Not in master', color: 'warning' });
                }
              }
              if (line.quantityMismatch) {
                lineBadges.push({ label: 'Qty mismatch', color: 'danger' });
              }

              return (
              <Card key={`${line.description}-${idx}`} className="p-3 mb-2">
                <View className="flex-row flex-wrap gap-1 mb-1">
                  {lineBadges.map((b) => (
                    <Badge key={b.label} label={b.label} color={b.color} />
                  ))}
                </View>
                <Text className="text-sm font-semibold text-text">{line.description}</Text>
                <Text className="text-xs text-muted mt-0.5">
                  Qty {line.quantity}
                  {line.docQuantity != null ? ` (doc ${line.docQuantity})` : ''}
                  {line.unit ? ` ${line.unit}` : ''}
                  {line.rate != null ? ` · ₹${line.rate}` : ''}
                  {line.confidence != null ? ` · match ${(line.confidence * 100).toFixed(0)}%` : ''}
                </Text>
                {line.unmatchedReason && !line.resourceId ? (
                  <Text className="text-xs text-warning mt-1">{line.unmatchedReason}</Text>
                ) : null}
                {editable ? (
                  <View className="mt-2">
                    <Text className="text-[11px] text-muted mb-1">Catalog item</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row gap-2">
                      <Pressable
                        onPress={() =>
                          setLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? { ...l, resourceId: null, resourceName: null, keep: false }
                                : l,
                            ),
                          )
                        }
                        className="px-2 py-1 rounded-md border border-border mr-2"
                      >
                        <Text className="text-xs text-muted">Drop</Text>
                      </Pressable>
                      {pickerItems.map((r: Resource) => (
                        <Pressable
                          key={r.id}
                          onPress={() =>
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx
                                  ? {
                                      ...l,
                                      resourceId: r.id,
                                      resourceName: r.name,
                                      unit: l.unit || r.unit,
                                      keep: true,
                                      unmatchedReason: null,
                                    }
                                  : l,
                              ),
                            )
                          }
                          className={`px-2 py-1 rounded-md border mr-2 ${
                            line.resourceId === r.id ? 'border-primary bg-primary/10' : 'border-border'
                          } ${suggestedIds.has(r.id) ? 'border-accent' : ''}`}
                        >
                          <Text className="text-xs text-text" numberOfLines={1}>
                            {suggestedIds.has(r.id) ? '★ ' : ''}
                            {r.name}
                          </Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                    <Text className="text-xs text-text mt-1">
                      Selected: {line.resourceName || (line.keep === false ? '(dropped)' : '— none —')}
                    </Text>
                  </View>
                ) : (
                  <Text className="text-xs text-text mt-1">{line.resourceName || 'Unmapped'}</Text>
                )}
              </Card>
            );
            })}
            {message.rawText && !message.rawText.trimStart().startsWith('%PDF-') ? (
              <View className="mt-2 mb-4">
                <Text className="text-xs font-semibold text-muted mb-1">Source text</Text>
                <Text className="text-xs text-muted" numberOfLines={8}>
                  {message.rawText}
                </Text>
              </View>
            ) : message.rawText?.trimStart().startsWith('%PDF-') ? (
              <Text className="text-xs text-muted mt-2 mb-4">
                Could not show readable text from this PDF. Re-upload after the server update, or use Excel / a photo
                of the PO.
              </Text>
            ) : null}
            {editable ? (
              <View className="gap-2 mt-2">
                <Button label="Confirm as sales order" variant="accent" onPress={() => void saveAndConfirm()} />
                <Button
                  label="Ignore this PO"
                  variant="secondary"
                  onPress={() => {
                    void run(async () => {
                      await reject.mutateAsync(message.id);
                      onRejected();
                    });
                  }}
                />
              </View>
            ) : (
              <Button label="Close" variant="secondary" onPress={onClose} />
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
