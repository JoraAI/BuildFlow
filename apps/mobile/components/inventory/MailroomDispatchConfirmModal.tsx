/**
 * Enterprise mailroom — upload dispatch proof, verify matches, pick vehicle, approve dispatch.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  ScrollView,
  TextInput,
  Platform,
  KeyboardAvoidingView,
  ActivityIndicator,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Ionicons } from '@expo/vector-icons';
import { Button, toast, Card } from '@/components/ui';
import { errorMessageFromUnknown } from '@/utils/validation-errors';
import { useViewport } from '@/hooks/useViewport';
import {
  useConfirmMailroomDispatch,
  useDirectVehicleDispatch,
  useRejectMailroomDispatch,
  useUploadExternalInvoice,
  type ExternalInvoiceMatchRow,
  type MailroomPoCard,
} from '@/services/inbound-orders.queries';
import { useFleetVehicles, type FleetVehicle } from '@/services/fleet.queries';
import { readInboundPoFileAsBase64 } from '@/hooks/useInboundPoUpload';
import { poLabelFromCard } from '@/components/inventory/PoMailroomPoCard';
import { MailroomPartialReasonCategoryGrid } from '@/components/inventory/MailroomPartialReasonCategoryGrid';
import {
  mailroomPartialReasonExplanation,
} from '@/components/inventory/mailroom-partial-reason-helpers';
import type { MailroomPartialReasonCategory } from '@buildflow/shared';

type RowState = ExternalInvoiceMatchRow & { quantity: string; selected: boolean };

export type MailroomDispatchPreset = {
  card: MailroomPoCard;
  lineIds: string[];
};

export type MailroomDispatchSuccess = {
  dispatchHadPartialBalance?: boolean;
};

type Props = {
  visible: boolean;
  preset: MailroomDispatchPreset | null;
  onClose: () => void;
  onSuccess: (result?: MailroomDispatchSuccess) => void | Promise<void>;
};

export function MailroomDispatchConfirmModal({ visible, preset, onClose, onSuccess }: Props) {
  const { isPhone } = useViewport();
  const upload = useUploadExternalInvoice();
  const confirm = useConfirmMailroomDispatch();
  const directDispatch = useDirectVehicleDispatch();
  const reject = useRejectMailroomDispatch();
  const fleetQ = useFleetVehicles(visible);
  const confirmBusy = confirm.isPending || directDispatch.isPending || reject.isPending;

  const [documentId, setDocumentId] = useState<string | null>(null);
  const [proofFilename, setProofFilename] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [extractedPreview, setExtractedPreview] = useState<string[]>([]);
  const [extractionMethod, setExtractionMethod] = useState<string | null>(null);
  const [extractWarning, setExtractWarning] = useState<string | null>(null);
  const [matches, setMatches] = useState<RowState[]>([]);
  const [fleetVehicleId, setFleetVehicleId] = useState<string | null>(null);
  const [driverName, setDriverName] = useState('');
  const [partialReasonCategory, setPartialReasonCategory] =
    useState<MailroomPartialReasonCategory>('STOCK_UNAVAILABLE');
  const [partialDispatchNote, setPartialDispatchNote] = useState('');

  const reset = useCallback(() => {
    setDocumentId(null);
    setProofFilename(null);
    setUploadBusy(false);
    setUploadError(null);
    setExtractedPreview([]);
    setExtractionMethod(null);
    setExtractWarning(null);
    setMatches([]);
    setFleetVehicleId(null);
    setDriverName('');
    setPartialReasonCategory('STOCK_UNAVAILABLE');
    setPartialDispatchNote('');
  }, []);

  const rowsFromUpload = useCallback((uploaded: ExternalInvoiceMatchRow[]): RowState[] => {
    const preselect = new Set(preset?.lineIds ?? []);
    return uploaded.map((m) => {
      const selected =
        m.invoiceMatched === true &&
        (preselect.size === 0 || preselect.has(m.salesOrderLineId));
      return {
        ...m,
        selected,
        quantity: selected ? String(m.suggestedQty) : '0',
      };
    });
  }, [preset?.lineIds]);

  useEffect(() => {
    if (!visible) {
      reset();
      return;
    }
    if (!preset || documentId) return;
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
  }, [visible, preset, reset, documentId]);

  const pickProof = () => {
    void (async () => {
      if (!preset || uploadBusy) return;
      setUploadError(null);
      try {
        const pick = await DocumentPicker.getDocumentAsync({
          type: ['application/pdf', 'image/*'],
          copyToCacheDirectory: true,
        });
        if (pick.canceled || !pick.assets?.[0]) return;
        const asset = pick.assets[0];
        setProofFilename(asset.name || 'dispatch-proof.pdf');
        setUploadBusy(true);
        const file = await readInboundPoFileAsBase64({
          uri: asset.uri,
          name: asset.name,
          mimeType: asset.mimeType ?? undefined,
          file: asset.file,
        });
        const res = await upload.mutateAsync({
          salesOrderId: preset.card.salesOrderId,
          inboundOrderMessageId: preset.card.inboundId,
          ...file,
        });
        setDocumentId(res.documentId);
        setProofFilename(file.filename);
        setExtractedPreview(
          (res.extractedLines ?? []).map((l) =>
            l.unit ? `${l.description} · ${l.quantity} ${l.unit}` : `${l.description} · ${l.quantity}`,
          ),
        );
        setExtractionMethod(res.extractionMethod ?? null);
        setExtractWarning(res.extractWarning ?? null);
        setMatches(rowsFromUpload(res.matches));
        toast.success(
          res.extractedLines?.length
            ? 'Invoice read with AI — matched lines are selected below'
            : 'Proof saved — select lines manually to dispatch',
        );
      } catch (e) {
        const msg = errorMessageFromUnknown(e, 'Could not upload dispatch proof');
        setUploadError(msg);
        if (!documentId) setProofFilename(null);
        toast.error(msg);
      } finally {
        setUploadBusy(false);
      }
    })();
  };

  const applyFleet = (f: FleetVehicle) => {
    setFleetVehicleId(f.id);
    setDriverName(f.defaultDriverName ?? '');
  };

  const validation = useMemo(() => {
    const selected = matches.filter((r) => r.selected);
    const lineQtyErrors: Record<string, string> = {};
    let hasPartialBalance = false;
    for (const r of selected) {
      const raw = r.quantity.trim();
      if (!raw) {
        lineQtyErrors[r.salesOrderLineId] = 'Enter a quantity';
        continue;
      }
      const q = Number(raw);
      if (!Number.isFinite(q) || q <= 0) {
        lineQtyErrors[r.salesOrderLineId] = 'Must be greater than zero';
        continue;
      }
      if (q > r.maxQty + 0.0001) {
        lineQtyErrors[r.salesOrderLineId] = `Max ${r.maxQty}`;
        continue;
      }
      if (r.maxQty - q > 0.0001) hasPartialBalance = true;
    }
    return {
      vehicle: fleetVehicleId ? null : 'Select a vehicle to dispatch',
      lines: selected.length === 0 ? 'Select at least one line to ship' : null,
      partialNote:
        hasPartialBalance &&
        partialReasonCategory === 'OTHER' &&
        !partialDispatchNote.trim()
          ? 'Explain the outstanding balance (required for Other)'
          : null,
      lineQtyErrors,
      hasPartialBalance,
      canApprove:
        Boolean(fleetVehicleId) &&
        selected.length > 0 &&
        Object.keys(lineQtyErrors).length === 0 &&
        (!hasPartialBalance ||
          (partialReasonCategory !== 'OTHER' || Boolean(partialDispatchNote.trim()))),
    };
  }, [matches, fleetVehicleId, partialDispatchNote, partialReasonCategory]);

  const approve = () => {
    void (async () => {
      if (confirmBusy || uploadBusy) return;
      if (!validation.canApprove) return;
      const selected = matches.filter((r) => r.selected);
      const hasOutstanding = validation.hasPartialBalance;
      const vehicleId = fleetVehicleId;
      if (!vehicleId) return;
      try {
        const dispatchInput = {
          fleetVehicleId: vehicleId,
          driverName: driverName.trim() || null,
          matches: selected.map((r) => ({
            salesOrderLineId: r.salesOrderLineId,
            quantity: Number(r.quantity),
            selected: true,
          })),
          partialReason: hasOutstanding
            ? {
                reasonCategory: partialReasonCategory,
                explanation: mailroomPartialReasonExplanation(
                  partialReasonCategory,
                  partialDispatchNote,
                ),
              }
            : undefined,
        };
        if (documentId) {
          await confirm.mutateAsync({ documentId, ...dispatchInput });
        } else if (preset) {
          await directDispatch.mutateAsync({
            salesOrderId: preset.card.salesOrderId,
            ...dispatchInput,
          });
        } else {
          toast.error('Select a purchase order before dispatching');
          return;
        }
        toast.success('Dispatched — stock updated');
        await onSuccess({ dispatchHadPartialBalance: hasOutstanding });
        onClose();
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not confirm dispatch'));
      }
    })();
  };

  const rejectDoc = () => {
    void (async () => {
      if (confirmBusy || uploadBusy) return;
      if (!documentId) {
        onClose();
        return;
      }
      try {
        await reject.mutateAsync(documentId);
        toast.info('Proof rejected — lines stay in Yet to dispatch');
        onClose();
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not reject proof'));
      }
    })();
  };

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
            {(uploadBusy || confirmBusy) ? (
              <View className="absolute inset-0 z-20 bg-black/25 items-center justify-center rounded-t-2xl">
                <View className="bg-card rounded-xl px-5 py-4 items-center border border-border">
                  <ActivityIndicator size="large" />
                  <Text className="text-sm font-semibold text-text mt-3">
                    {uploadBusy ? 'Reading invoice…' : 'Confirming dispatch…'}
                  </Text>
                </View>
              </View>
            ) : null}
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
                label={
                  uploadBusy
                    ? 'Uploading…'
                    : documentId
                      ? 'Replace dispatch proof'
                      : 'Upload dispatch proof'
                }
                variant="secondary"
                size="sm"
                onPress={pickProof}
                disabled={uploadBusy || confirmBusy}
              />
              {documentId && proofFilename ? (
                <View className="mt-3 mb-2 rounded-xl border-2 border-emerald-600/50 bg-emerald-500/10 px-3 py-3">
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="checkmark-circle" size={22} color="#059669" />
                    <View className="flex-1 min-w-0">
                      <Text className="text-xs font-bold text-text uppercase tracking-wide">
                        Proof on file
                      </Text>
                      <Text className="text-sm font-semibold text-text mt-0.5" numberOfLines={2}>
                        {proofFilename}
                      </Text>
                    </View>
                  </View>
                  {extractionMethod && extractionMethod !== 'none' ? (
                    <Text className="text-[10px] text-muted mt-1">
                      Same AI read as PO inbox ({extractionMethod === 'vision' ? 'scan' : extractionMethod})
                    </Text>
                  ) : null}
                  {extractedPreview.length > 0 ? (
                    <Text className="text-[11px] text-muted mt-2">
                      Read from document: {extractedPreview.join(' · ')}
                    </Text>
                  ) : null}
                </View>
              ) : proofFilename && uploadBusy ? (
                <View className="mt-3 mb-2 flex-row items-center gap-2">
                  <ActivityIndicator size="small" />
                  <Text className="text-sm text-text flex-1" numberOfLines={2}>
                    Uploading {proofFilename}…
                  </Text>
                </View>
              ) : null}
              {uploadError ? (
                <Text className="text-xs text-danger bg-danger/10 rounded-lg px-3 py-2 mt-2 mb-2">{uploadError}</Text>
              ) : null}
              {extractWarning && documentId ? (
                <Text className="text-xs text-amber-800 bg-amber-500/15 rounded-lg px-3 py-2 mt-2 mb-2">
                  {extractWarning}
                </Text>
              ) : null}
              <Text className="text-[11px] text-muted mt-2 mb-3">
                Invoice or packing list — AI reads it like PO inbox upload; tick lines to dispatch (unmatched lines
                stay in Yet to dispatch).
              </Text>
              {preset && matches.length === 0 ? (
                <Text className="text-xs text-amber-700 bg-amber-500/10 rounded-lg px-3 py-2 mb-3">
                  No lines ready to dispatch for this PO. Close and drag the item from Yet to dispatch onto
                  Dispatched again.
                </Text>
              ) : null}

              <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">Vehicle</Text>
              {validation.vehicle ? (
                <Text className="text-xs text-danger mb-2">{validation.vehicle}</Text>
              ) : null}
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

              {validation.lines ? (
                <Text className="text-xs text-danger mb-2">{validation.lines}</Text>
              ) : null}
              {matches.length > 0 ? (
                <>
                  <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">
                    Verify quantities
                  </Text>
                  <Text className="text-[11px] text-muted mb-2">
                    Partial dispatch: pick one reason category for all lines left outstanding on this PO.
                  </Text>
                  {validation.hasPartialBalance ? (
                    <>
                      <MailroomPartialReasonCategoryGrid
                        reasonCategory={partialReasonCategory}
                        onSelect={setPartialReasonCategory}
                      />
                      <TextInput
                        className={`border rounded-lg px-3 py-2 text-sm text-text mb-1 min-h-[64px] ${
                          validation.partialNote ? 'border-danger' : 'border-border'
                        }`}
                        multiline
                        placeholder={
                          partialReasonCategory === 'OTHER'
                            ? 'Explain the outstanding balance (required)'
                            : 'Optional notes beyond the category label'
                        }
                        value={partialDispatchNote}
                        onChangeText={setPartialDispatchNote}
                      />
                      {validation.partialNote ? (
                        <Text className="text-xs text-danger mb-3">{validation.partialNote}</Text>
                      ) : (
                        <View className="mb-3" />
                      )}
                    </>
                  ) : null}
                  {matches.map((r) => (
                    <Card key={r.salesOrderLineId} className="p-3 mb-2 border border-border">
                      <Pressable onPress={() =>
                        setMatches((prev) =>
                          prev.map((x) =>
                            x.salesOrderLineId === r.salesOrderLineId
                              ? {
                                  ...x,
                                  selected: !x.selected,
                                  quantity: !x.selected ? String(x.suggestedQty) : '0',
                                }
                              : x,
                          ),
                        )
                      }
                      >
                        <View className="flex-row items-center gap-2">
                          <Ionicons
                            name={r.selected ? 'checkbox' : 'square-outline'}
                            size={18}
                            color={r.selected ? '#059669' : '#94a3b8'}
                          />
                          <Text className="text-sm font-medium text-text flex-1">{r.itemName}</Text>
                        </View>
                        {documentId ? (
                          <Text
                            className={`text-[10px] mt-1 ml-6 ${
                              r.invoiceMatched ? 'text-emerald-700' : 'text-muted'
                            }`}
                          >
                            {r.invoiceMatched ? 'On invoice' : 'Not on invoice'} · {r.invoiceDescription}
                          </Text>
                        ) : null}
                      </Pressable>
                      <TextInput
                        className={`border rounded-lg px-2 py-1.5 mt-2 text-sm ${
                          validation.lineQtyErrors[r.salesOrderLineId] ? 'border-danger' : 'border-border'
                        }`}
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
                      {validation.lineQtyErrors[r.salesOrderLineId] ? (
                        <Text className="text-[10px] text-danger mt-1">
                          {validation.lineQtyErrors[r.salesOrderLineId]}
                        </Text>
                      ) : (
                        <Text className="text-[10px] text-muted mt-1">Max {r.maxQty}</Text>
                      )}
                    </Card>
                  ))}
                </>
              ) : null}
            </ScrollView>
            <View className="px-4 pb-4 pt-2 flex-row gap-2 border-t border-border">
              <Button
                label="Cancel"
                variant="secondary"
                className="flex-1"
                onPress={rejectDoc}
                disabled={uploadBusy || confirmBusy}
              />
              <Button
                label="Approve dispatch"
                variant="accent"
                className="flex-1"
                onPress={approve}
                disabled={!preset || uploadBusy || confirmBusy || !validation.canApprove}
              />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}