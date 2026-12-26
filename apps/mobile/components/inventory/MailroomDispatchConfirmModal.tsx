/**
 * Enterprise mailroom — upload dispatch proof, verify matches, pick vehicle, approve dispatch.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { isMailroomDispatchAlreadyDoneError } from '@/utils/mailroom-dispatch-errors';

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
  const fleetQ = useFleetVehicles(true, { enabled: visible });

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
  const [finishingAfterApprove, setFinishingAfterApprove] = useState(false);
  const approveInFlightRef = useRef(false);
  const confirmBusy =
    confirm.isPending || directDispatch.isPending || reject.isPending || finishingAfterApprove;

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
    setFinishingAfterApprove(false);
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
    if (!preset) return;
    reset();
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
          ...(preset.card.inboundId ? { inboundOrderMessageId: preset.card.inboundId } : {}),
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
    let hasQtyShortfallOnSelected = false;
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
      if (r.maxQty - q > 0.0001) hasQtyShortfallOnSelected = true;
    }
    const hasUncheckedLines =
      matches.length > 0 && selected.length > 0 && matches.some((r) => !r.selected);
    const needsPartialReason = hasQtyShortfallOnSelected || hasUncheckedLines;
    return {
      vehicle: fleetVehicleId ? null : 'Select a vehicle to dispatch',
      lines: selected.length === 0 ? 'Select at least one line to ship' : null,
      partialNote:
        needsPartialReason &&
        partialReasonCategory === 'OTHER' &&
        !partialDispatchNote.trim()
          ? 'Explain the outstanding balance (required for Other)'
          : null,
      lineQtyErrors,
      needsPartialReason,
      canApprove:
        Boolean(fleetVehicleId) &&
        selected.length > 0 &&
        Object.keys(lineQtyErrors).length === 0 &&
        (!needsPartialReason ||
          (partialReasonCategory !== 'OTHER' || Boolean(partialDispatchNote.trim()))),
    };
  }, [matches, fleetVehicleId, partialDispatchNote, partialReasonCategory]);

  const finishDispatchSuccess = useCallback(
    async (hasOutstanding: boolean) => {
      toast.success('Dispatched — stock updated');
      setFinishingAfterApprove(true);
      try {
        try {
          await onSuccess({ dispatchHadPartialBalance: hasOutstanding });
        } catch {
          // API dispatch already succeeded — do not show a false failure toast.
          toast.info('Dispatch saved — finishing board refresh…');
        }
        onClose();
      } finally {
        setFinishingAfterApprove(false);
        approveInFlightRef.current = false;
      }
    },
    [onClose, onSuccess],
  );

  const approve = () => {
    void (async () => {
      if (uploadBusy || approveInFlightRef.current || confirm.isPending || directDispatch.isPending) return;
      if (!validation.canApprove) return;
      const selected = matches.filter((r) => r.selected);
      const hasOutstanding = validation.needsPartialReason;
      const vehicleId = fleetVehicleId;
      if (!vehicleId) return;
      approveInFlightRef.current = true;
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
      try {
        if (documentId) {
          await confirm.mutateAsync({ documentId, ...dispatchInput });
        } else if (preset) {
          await directDispatch.mutateAsync({
            salesOrderId: preset.card.salesOrderId,
            ...dispatchInput,
          });
        } else {
          toast.error('Select a purchase order before dispatching');
          approveInFlightRef.current = false;
          return;
        }
        await finishDispatchSuccess(hasOutstanding);
      } catch (e) {
        if (isMailroomDispatchAlreadyDoneError(e)) {
          await finishDispatchSuccess(hasOutstanding);
          return;
        }
        toast.error(errorMessageFromUnknown(e, 'Could not confirm dispatch'));
        approveInFlightRef.current = false;
      }
    })();
  };

  const dismissBlocked = uploadBusy || confirmBusy;

  const cancelDispatch = () => {
    void (async () => {
      if (confirmBusy || uploadBusy) return;
      if (documentId) {
        try {
          await reject.mutateAsync(documentId);
          toast.info('Dispatch cancelled — proof removed');
        } catch (e) {
          toast.error(errorMessageFromUnknown(e, 'Could not remove proof'));
        }
      }
      onClose();
    })();
  };

  const poLabel = preset ? poLabelFromCard(preset.card) : 'PO';

  return (
    <Modal
      visible={visible}
      transparent
      animationType={Platform.OS === 'ios' ? 'slide' : 'fade'}
      onRequestClose={dismissBlocked ? () => {} : onClose}
    >
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable className="flex-1 bg-black/40 justify-end" onPress={dismissBlocked ? undefined : onClose}>
          <Pressable
            className={`bg-card rounded-t-2xl max-h-[92%] ${isPhone ? '' : 'mx-auto w-full max-w-lg'}`}
            onPress={(e) => e.stopPropagation()}
          >
            {(uploadBusy || confirmBusy) ? (
              <View className="absolute inset-0 z-20 bg-black/25 items-center justify-center rounded-t-2xl">
                <View className="bg-card rounded-xl px-5 py-4 items-center border border-border">
                  <ActivityIndicator size="large" />
                  <Text className="text-sm font-semibold text-text mt-3">
                    {uploadBusy
                      ? 'Reading invoice…'
                      : finishingAfterApprove
                        ? 'Updating mailroom…'
                        : 'Confirming dispatch…'}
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
              <Pressable
                onPress={dismissBlocked ? undefined : onClose}
                hitSlop={12}
                accessibilityLabel="Close"
              >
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
                placeholder="Driver name"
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
                  {validation.needsPartialReason ? (
                    <View className="mt-4 pt-3 border-t border-border">
                      <Text className="text-xs font-semibold text-muted uppercase tracking-wide mb-1">
                        Reason for outstanding
                      </Text>
                      <Text className="text-[11px] text-muted mb-3">
                        Unchecked lines or partial quantities stay on this PO — pick one reason for everything
                        left outstanding.
                      </Text>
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
                        <Text className="text-xs text-danger mb-1">{validation.partialNote}</Text>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : null}
            </ScrollView>
            <View className="px-4 pb-4 pt-2 flex-row gap-2 border-t border-border">
              <Button
                label="Cancel"
                variant="secondary"
                className="flex-1"
                onPress={cancelDispatch}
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