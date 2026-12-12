/**
 * Incoming customer POs (WhatsApp / email / upload) → review → confirm Sales Order.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView, TextInput } from 'react-native';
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
import { pickImage } from '@/utils/pick-image';
import {
  useInboundOrders,
  useUploadInboundOrder,
  useAcceptInboundOrder,
  useRejectInboundOrder,
  usePatchInboundOrder,
  type InboundOrderMessage,
  type InboundOrderLine,
  type InboundOrderExtract,
} from '@/services/inbound-orders.queries';
import { useResources, type Resource } from '@/services/estimate.queries';

function readFileAsBase64(asset: { uri: string; name?: string; mimeType?: string }) {
  return new Promise<{ fileContent: string; filename: string; contentType: string }>((resolve, reject) => {
    void (async () => {
      try {
        const res = await fetch(asset.uri);
        const blob = await res.blob();
        const reader = new FileReader();
        reader.onloadend = () => {
          const str = reader.result as string;
          const comma = str.indexOf(',');
          resolve({
            fileContent: comma >= 0 ? str.slice(comma + 1) : str,
            filename: asset.name || 'po.pdf',
            contentType: asset.mimeType || 'application/pdf',
          });
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      } catch (e) {
        reject(e);
      }
    })();
  });
}

function statusColor(status: string): 'warning' | 'success' | 'danger' | 'neutral' {
  if (status === 'NEEDS_REVIEW' || status === 'EXTRACTING' || status === 'RECEIVED') return 'warning';
  if (status === 'ACCEPTED') return 'success';
  if (status === 'FAILED' || status === 'REJECTED') return 'danger';
  return 'neutral';
}

export default function InboundOrdersScreen() {
  const { busy, run } = useBusy();
  const { isPhone } = useViewport();
  const list = useInboundOrders();
  const upload = useUploadInboundOrder();
  const accept = useAcceptInboundOrder();
  const reject = useRejectInboundOrder();
  const [review, setReview] = useState<InboundOrderMessage | null>(null);

  const rows = useMemo(() => list.data ?? [], [list.data]);

  const uploadAsset = async (asset: { uri: string; name?: string; mimeType?: string }) => {
    await run(async () => {
      const file = await readFileAsBase64(asset);
      const row = await upload.mutateAsync(file);
      toast.success(row.status === 'NEEDS_REVIEW' ? 'Draft ready for review' : `Status: ${row.status}`);
      if (row.status === 'NEEDS_REVIEW' || row.status === 'FAILED') setReview(row);
    });
  };

  const pickUpload = async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { getDocumentAsync } = require('expo-document-picker');
      const result = await getDocumentAsync({ multiple: false, type: ['application/pdf', 'image/*', 'text/*'] });
      if (result.canceled || !result.assets?.length) return;
      await uploadAsset(result.assets[0]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed');
    }
  };

  const pickPhoto = async () => {
    const result = await pickImage({ fromCamera: true, quality: 0.85 });
    if (result.canceled || !result.assets?.[0]) return;
    const a = result.assets[0];
    await uploadAsset({
      uri: a.uri,
      name: a.fileName ?? 'po.jpg',
      mimeType: a.mimeType ?? 'image/jpeg',
    });
  };

  return (
    <View className="flex-1 bg-surface">
      <BusyOverlay visible={busy} />
      <View className="px-4 pt-4 pb-2 flex-row items-center justify-between gap-2">
        <View className="flex-1 min-w-0">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>Incoming orders</Text>
          <Text className="text-sm text-muted mt-0.5" numberOfLines={2}>
            Customer POs from WhatsApp, email, or upload — review then confirm as a sales order
          </Text>
        </View>
        <View className="flex-row gap-2 shrink-0">
          <Button label="Photo" variant="secondary" size="sm" onPress={() => void pickPhoto()} />
          <Button label="Upload PO" variant="accent" size="sm" onPress={() => void pickUpload()} />
        </View>
      </View>

      {list.isLoading ? (
        <LoadingSkeleton className="mx-4 mt-2 h-24" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No incoming POs yet"
          description="Upload a PO, connect email/WhatsApp in Settings, or wait for new messages."
        />
      ) : (
        <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 48 }}>
          {rows.map((item: InboundOrderMessage) => (
            <Pressable key={item.id} onPress={() => setReview(item)} className="px-4 mb-2">
              <Card className="p-4">
                <View className="flex-row items-start justify-between gap-2">
                  <View className="flex-1 min-w-0">
                    <Text className="text-sm font-semibold text-text" numberOfLines={1}>
                      {item.subject || item.fromPhone || item.fromAddress || 'Inbound PO'}
                    </Text>
                    <Text className="text-xs text-muted mt-0.5">
                      {item.channel} · {new Date(item.receivedAt).toLocaleString('en-IN')}
                      {item.salesOrder?.soNumber ? ` · ${item.salesOrder.soNumber}` : ''}
                    </Text>
                    {item.errorNotes ? (
                      <Text className="text-xs text-danger mt-1" numberOfLines={2}>
                        {item.errorNotes}
                      </Text>
                    ) : null}
                  </View>
                  <Badge label={item.status.replace('_', ' ')} color={statusColor(item.status)} />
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
            toast.success('Sales order confirmed');
          }}
          onRejected={() => {
            setReview(null);
            toast.success('Inbound order discarded');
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
            <Text className="text-lg font-bold text-text">Review inbound PO</Text>
            <Badge label={message.status.replace('_', ' ')} color={statusColor(message.status)} />
          </View>
          <ScrollView className="px-4" contentContainerStyle={{ paddingBottom: 24 }}>
            <Text className="text-xs text-muted mb-2">
              {message.channel} · {message.fromPhone || message.fromAddress || '—'}
              {extractionLabel ? ` · ${extractionLabel}` : ''}
            </Text>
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
            {message.rawText ? (
              <View className="mt-2 mb-4">
                <Text className="text-xs font-semibold text-muted mb-1">Source text</Text>
                <Text className="text-xs text-muted" numberOfLines={8}>
                  {message.rawText}
                </Text>
              </View>
            ) : null}
            {editable ? (
              <View className="gap-2 mt-2">
                <Button label="Confirm sales order" variant="accent" onPress={() => void saveAndConfirm()} />
                <Button
                  label="Discard"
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
