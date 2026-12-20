/**
 * Enterprise mailroom — upload dispatch proof, verify matches, pick vehicle, approve dispatch.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  ScrollView,
  TextInput,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Ionicons } from '@expo/vector-icons';
import { Button, BusyOverlay, useBusy, toast, Card } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useConfirmMailroomDispatch,
  useRejectMailroomDispatch,
  useUploadExternalInvoice,
  type ExternalInvoiceMatchRow,
  type MailroomPoCard,
} from '@/services/inbound-orders.queries';
import { useFleetVehicles, type FleetVehicle } from '@/services/fleet.queries';
import { readInboundPoFileAsBase64 } from '@/hooks/useInboundPoUpload';
import { poLabelFromCard } from '@/components/inventory/PoMailroomPoCard';

type RowState = ExternalInvoiceMatchRow & { quantity: string; selected: boolean };

export type MailroomDispatchPreset = {
  card: MailroomPoCard;
  lineIds: string[];
};

type Props = {
  visible: boolean;
  preset: MailroomDispatchPreset | null;
  onClose: () => void;
  onSuccess: () => void;
};

export function MailroomDispatchConfirmModal({ visible, preset, onClose, onSuccess }: Props) {
  const { isPhone } = useViewport();
  const upload = useUploadExternalInvoice();
  const confirm = useConfirmMailroomDispatch();
  const reject = useRejectMailroomDispatch();
  const fleetQ = useFleetVehicles(visible);
  const { busy, run } = useBusy();

  const [documentId, setDocumentId] = useState<string | null>(null);
  const [proofFilename, setProofFilename] = useState<string | null>(null);
  const [matches, setMatches] = useState<RowState[]>([]);
  const [fleetVehicleId, setFleetVehicleId] = useState<string | null>(null);
  const [driverName, setDriverName] = useState('');

  const reset = useCallback(() => {
    setDocumentId(null);
    setProofFilename(null);
    setMatches([]);
    setFleetVehicleId(null);
    setDriverName('');
  }, []);

  const mergeUploadMatches = useCallback((prev: RowState[], uploaded: ExternalInvoiceMatchRow[]) => {
    const byLine = new Map(prev.map((r) => [r.salesOrderLineId, r]));
    for (const m of uploaded) {
      const existing = byLine.get(m.salesOrderLineId);
      byLine.set(m.salesOrderLineId, {
        ...m,
        quantity: existing?.quantity ?? String(m.suggestedQty),
        selected: m.confidence >= 0.5 || existing?.selected === true,
      });
    }
    return [...byLine.values()];
  }, []);

  useEffect(() => {
    if (!visible) {
      reset();
      return;
    }
    if (!preset) return;
    const preselect = new Set(preset.lineIds);
    const seeded: RowState[] = preset.card.lines
      .filter((l) => preselect.has(l.salesOrderLineId))
      .map((l) => ({
        salesOrderLineId: l.salesOrderLineId,
        itemName: l.itemName,
        suggestedQty: l.remainingQty,
        maxQty: l.remainingQty,
        confidence: 1,
        invoiceDescription: l.itemName,
        quantity: String(l.remainingQty),
        selected: true,
      }));
    setMatches(seeded);
  }, [visible, preset, reset]);

  const pickProof = () =>
    void run(async () => {
      if (!preset) return;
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
      const res = await upload.mutateAsync({
        salesOrderId: preset.card.salesOrderId,
        inboundOrderMessageId: preset.card.inboundId,
        ...file,
      });
      setDocumentId(res.documentId);
      setProofFilename(file.filename);
      setMatches((prev) => mergeUploadMatches(prev, res.matches));
      toast.success('Document uploaded — verify quantities below');
    });

  const applyFleet = (f: FleetVehicle) => {
    setFleetVehicleId(f.id);
    setDriverName(f.defaultDriverName ?? '');
  };

  const approve = () =>
    void run(async () => {
      if (!documentId) {
        toast.error('Upload a dispatch proof (invoice or packing list) first');
        return;
      }
      if (!fleetVehicleId) {
        toast.error('Select a vehicle');
        return;
      }
      const selected = matches.filter((r) => r.selected);
      if (selected.length === 0) {
        toast.error('Select at least one line');
        return;
      }
      for (const r of selected) {
        const q = Number(r.quantity);
        if (!Number.isFinite(q) || q <= 0 || q > r.maxQty + 0.0001) {
          toast.error(`Invalid qty for ${r.itemName}`);
          return;
        }
      }
      await confirm.mutateAsync({
        documentId,
        fleetVehicleId,
        driverName: driverName.trim() || null,
        matches: selected.map((r) => ({
          salesOrderLineId: r.salesOrderLineId,
          quantity: Number(r.quantity),
          selected: true,
        })),
      });
      toast.success('Dispatched — stock updated');
      onSuccess();
      onClose();
    });

  const rejectDoc = () =>
    void run(async () => {
      if (!documentId) {
        onClose();
        return;
      }
      await reject.mutateAsync(documentId);
      toast.info('Proof rejected — lines stay in Yet to dispatch');
      onClose();
    });

  const poLabel = preset ? poLabelFromCard(preset.card) : 'PO';

  return (
    <Modal
      visible={visible}
      transparent
      animationType={Platform.OS === 'ios' ? 'slide' : 'fade'}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable className="flex-1 bg-black/40 justify-end" onPress={onClose}>
          <Pressable
            className={`bg-card rounded-t-2xl max-h-[92%] ${isPhone ? '' : 'mx-auto w-full max-w-lg'}`}
            onPress={(e) => e.stopPropagation()}
          >
            <BusyOverlay visible={busy} />
            <View className="px-4 pt-4 pb-2 border-b border-border flex-row items-center justify-between">
              <View className="flex-1 min-w-0 pr-2">
                <Text className="text-base font-bold text-text">Confirm dispatch</Text>
                <Text className="text-xs text-muted mt-0.5" numberOfLines={1}>
                  {poLabel} · {preset?.card.customerName}
                </Text>
              </View>
              <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
                <Ionicons name="close" size={24} color="#64748b" />
              </Pressable>
            </View>
            <ScrollView className="px-4 py-3" keyboardShouldPersistTaps="handled">
              <Button
                label={documentId ? 'Re-upload proof' : 'Upload dispatch proof'}
                variant="secondary"
                size="sm"
                onPress={pickProof}
              />
              {proofFilename ? (
                <View className="flex-row items-center gap-2 mt-2 mb-1">
                  <Ionicons name="document-text" size={16} color="#059669" />
                  <Text className="text-xs text-emerald-700 flex-1" numberOfLines={2}>
                    {proofFilename}
                  </Text>
                </View>
              ) : null}
              <Text className="text-[11px] text-muted mt-2 mb-3">
                Invoice or packing list — we match lines before stock leaves the warehouse.
              </Text>
              {preset && matches.length === 0 ? (
                <Text className="text-xs text-amber-700 bg-amber-500/10 rounded-lg px-3 py-2 mb-3">
                  No lines ready to dispatch for this PO. Close and drag the item from Yet to dispatch onto
                  Dispatched again.
                </Text>
              ) : null}

              <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">Vehicle</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-3">
                <View className="flex-row gap-2">
                  {(fleetQ.data ?? []).map((f: FleetVehicle) => (
                    <Pressable
                      key={f.id}
                      onPress={() => applyFleet(f)}
                      className={`px-3 py-2 rounded-xl border ${
                        fleetVehicleId === f.id ? 'border-primary bg-primary/10' : 'border-border'
                      }`}
                    >
                      <Text className="text-xs font-semibold text-text">
                        {f.displayName?.trim() || f.registrationNumber}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
              <TextInput
                className="border border-border rounded-xl px-3 py-2 text-sm text-text mb-3"
                placeholder="Driver name (optional)"
                value={driverName}
                onChangeText={setDriverName}
              />

              {matches.length > 0 ? (
                <>
                  <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">
                    Verify quantities
                  </Text>
                  {matches.map((r) => (
                    <Card key={r.salesOrderLineId} className="p-3 mb-2 border border-border">
                      <Pressable onPress={() =>
                        setMatches((prev) =>
                          prev.map((x) =>
                            x.salesOrderLineId === r.salesOrderLineId
                              ? { ...x, selected: !x.selected }
                              : x,
                          ),
                        )
                      }
                      >
                        <Text className="text-sm font-medium text-text">{r.itemName}</Text>
                        <Text className="text-[10px] text-muted mt-0.5">{r.invoiceDescription}</Text>
                      </Pressable>
                      <TextInput
                        className="border border-border rounded-lg px-2 py-1.5 mt-2 text-sm"
                        value={r.quantity}
                        keyboardType="decimal-pad"
                        editable={r.selected}
                        onChangeText={(q) =>
                          setMatches((prev) =>
                            prev.map((x) =>
                              x.salesOrderLineId === r.salesOrderLineId ? { ...x, quantity: q } : x,
                            ),
                          )
                        }
                      />
                      <Text className="text-[10px] text-muted mt-1">Max {r.maxQty}</Text>
                    </Card>
                  ))}
                </>
              ) : null}
            </ScrollView>
            <View className="px-4 pb-4 pt-2 flex-row gap-2 border-t border-border">
              <Button label="Reject proof" variant="secondary" className="flex-1" onPress={rejectDoc} />
              <Button label="Approve dispatch" variant="accent" className="flex-1" onPress={approve} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}