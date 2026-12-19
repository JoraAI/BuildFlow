/**
 * Add open order lines to a draft ride (no stock move — start on ride board).
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { Ionicons } from '@expo/vector-icons';
import { Button, BusyOverlay, useBusy, toast } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useOpenShipments,
  useCreateDeliveryRun,
  useUpdateDeliveryRun,
  useDeliveryRuns,
  useDeliveryRun,
  type DeliveryRun,
  type OpenShipmentLine,
} from '@/services/sales.queries';
import { dateOnlyFromDate, todayDateOnly, parseDateOnlyToDate } from '@/utils/date-field';
import { formatDateTimeLabel, parseDateTimeLocalValue, toDateTimeLocalValue } from '@/utils/datetime-field';
import { rideDisplayName } from '@/utils/ride-display';
import { errorMessageFromUnknown } from '@/utils/validation-errors';

export const RIDE_PLACEHOLDER_VEHICLE_CODE = 'RIDE';

type PickRow = OpenShipmentLine & {
  shipQty: string;
  selected: boolean;
  tentativeReachLocal: string;
};

export type MailroomSheetContext = {
  poLabel?: string;
  customerName?: string;
  dropTargetLabel?: string;
  entry?: 'drag_po' | 'drag_line' | 'tap';
};

export type DispatchSheetPreset = {
  salesOrderId?: string;
  preselectLineIds?: string[];
  qtyByLineId?: Record<string, string>;
  draftRunId?: string;
  mailroomContext?: MailroomSheetContext;
};

const DispatchLineRow = memo(function DispatchLineRow({
  row: r,
  onToggle,
  onQty,
  onFillMax,
  onTentativeReach,
}: {
  row: PickRow;
  onToggle: (lineId: string) => void;
  onQty: (lineId: string, qty: string) => void;
  onFillMax: (lineId: string, max: number) => void;
  onTentativeReach: (lineId: string, value: string) => void;
}) {
  const qtyNum = Number(r.shipQty);
  const qtyInvalid =
    r.selected &&
    (!Number.isFinite(qtyNum) || qtyNum <= 0 || qtyNum > r.remainingQty + 0.0001);

  return (
    <View
      className={`mb-2 p-3 rounded-xl border ${r.selected ? 'border-primary bg-primary/5' : 'border-border'}`}
    >
      <View className="flex-row items-start gap-2">
        <Pressable
          onPress={() => onToggle(r.salesOrderLineId)}
          hitSlop={8}
          className={`w-6 h-6 rounded-md border items-center justify-center mt-0.5 ${
            r.selected ? 'border-primary bg-primary' : 'border-border bg-card'
          }`}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: r.selected }}
        >
          {r.selected ? <Ionicons name="checkmark" size={16} color="#fff" /> : null}
        </Pressable>
        <View className="flex-1 min-w-0">
          <Text className="text-sm font-semibold text-text">
            {r.customerName} · {r.soNumber}
          </Text>
          <Text className="text-xs text-muted mt-0.5">
            {r.itemName} · rem {r.remainingQty} {r.unit}
          </Text>
        </View>
      </View>
      {r.selected ? (
        <View className="mt-2 gap-2 pl-8" onStartShouldSetResponder={() => true}>
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="text-[11px] text-muted">Qty</Text>
            <View className="flex-row items-center gap-1">
              <TextInput
                className={`border rounded-lg px-2 py-1 text-sm text-text bg-card w-24 ${
                  qtyInvalid ? 'border-danger' : 'border-border'
                }`}
                keyboardType="decimal-pad"
                value={r.shipQty}
                onChangeText={(t) => onQty(r.salesOrderLineId, t)}
              />
              <Pressable
                onPress={() => onFillMax(r.salesOrderLineId, r.remainingQty)}
                className="px-2 py-1 rounded-md border border-border"
              >
                <Text className="text-[10px] font-semibold text-muted">Max</Text>
              </Pressable>
            </View>
          </View>
          <View>
            <Text className="text-[11px] text-muted mb-1">Tentative reach (optional)</Text>
            <TextInput
              className="border border-border rounded-lg px-2 py-1.5 text-sm text-text"
              value={r.tentativeReachLocal}
              onChangeText={(t) => onTentativeReach(r.salesOrderLineId, t)}
              placeholder="YYYY-MM-DDTHH:mm"
            />
          </View>
        </View>
      ) : null}
    </View>
  );
});

function buildRowsFromShipments(
  list: OpenShipmentLine[],
  preset?: DispatchSheetPreset | null,
  existingRun?: DeliveryRun | null,
): PickRow[] {
  const scoped = preset?.salesOrderId ? list.filter((l) => l.salesOrderId === preset.salesOrderId) : list;
  const preselect = new Set(preset?.preselectLineIds ?? []);
  const onRun = new Map((existingRun?.lines ?? []).map((l) => [l.salesOrderLineId, l]));

  return scoped.map((l) => {
    const qtyOverride = preset?.qtyByLineId?.[l.salesOrderLineId];
    const runLine = onRun.get(l.salesOrderLineId);
    const onDraft = Boolean(runLine);
    return {
      ...l,
      shipQty: qtyOverride?.trim()
        ? qtyOverride
        : runLine
          ? String(runLine.quantity)
          : String(l.remainingQty),
      selected: onDraft
        ? true
        : preset?.preselectLineIds?.length
          ? preselect.has(l.salesOrderLineId)
          : Boolean(preset?.salesOrderId),
      tentativeReachLocal: runLine?.tentativeDeliveryAt
        ? toDateTimeLocalValue(new Date(runLine.tentativeDeliveryAt))
        : '',
    };
  });
}

function scheduleFromRun(run: DeliveryRun | null | undefined) {
  if (!run) {
    return {
      runDate: dateOnlyFromDate(new Date()),
      plannedDepartLocal: toDateTimeLocalValue(new Date()),
    };
  }
  const v = run.vehicles[0];
  return {
    runDate: run.runDate?.slice(0, 10) ?? dateOnlyFromDate(new Date()),
    plannedDepartLocal: v?.plannedDepartAt
      ? toDateTimeLocalValue(new Date(v.plannedDepartAt))
      : toDateTimeLocalValue(new Date()),
  };
}

function mergeRideLines(
  existing: DeliveryRun['lines'] | undefined,
  selected: PickRow[],
  vehicleCode: string,
) {
  const map = new Map<
    string,
    {
      salesOrderLineId: string;
      quantity: number;
      vehicleCode: string;
      tentativeDeliveryAt?: string;
    }
  >();
  for (const l of existing ?? []) {
    map.set(l.salesOrderLineId, {
      salesOrderLineId: l.salesOrderLineId,
      quantity: Number(l.quantity),
      vehicleCode,
      ...(l.tentativeDeliveryAt
        ? { tentativeDeliveryAt: new Date(l.tentativeDeliveryAt).toISOString() }
        : {}),
    });
  }
  for (const r of selected) {
    map.set(r.salesOrderLineId, {
      salesOrderLineId: r.salesOrderLineId,
      quantity: Number(r.shipQty),
      vehicleCode,
      tentativeDeliveryAt: parseDateTimeLocalValue(r.tentativeReachLocal)?.toISOString(),
    });
  }
  return [...map.values()];
}

function vehiclePayloadFromExisting(
  existing: DeliveryRun | null | undefined,
  plannedDepartLocal: string,
) {
  const v = existing?.vehicles[0];
  const code = v?.code || RIDE_PLACEHOLDER_VEHICLE_CODE;
  return {
    code,
    label: v?.label?.trim() || 'Assign on ride board',
    driverName: v?.driverName?.trim() || null,
    fleetVehicleId: v?.fleetVehicleId ?? undefined,
    transportMode: v?.transportMode === 'THIRD_PARTY' ? ('THIRD_PARTY' as const) : ('OWN' as const),
    transporterName: v?.transporterName?.trim() || null,
    plannedDepartAt: parseDateTimeLocalValue(plannedDepartLocal)?.toISOString(),
  };
}

export function DispatchSheet({
  open,
  onClose,
  preset,
}: {
  open: boolean;
  onClose: () => void;
  preset?: DispatchSheetPreset | null;
}) {
  const { isPhone, height: viewportHeight } = useViewport();
  const sheetMaxHeight = isPhone ? viewportHeight * 0.94 : viewportHeight * 0.92;
  const sheetMinHeight = isPhone ? undefined : Math.min(viewportHeight * 0.72, 640);
  const { busy, run } = useBusy();
  const openShipments = useOpenShipments(open, { refetchOnWindowFocus: false });
  const createRun = useCreateDeliveryRun();
  const updateRun = useUpdateDeliveryRun();

  const today = todayDateOnly();
  const rangeFrom = useMemo(() => {
    const d = parseDateOnlyToDate(today);
    d.setUTCDate(d.getUTCDate() - 3);
    return d.toISOString().slice(0, 10);
  }, [today]);
  const rangeTo = useMemo(() => {
    const d = parseDateOnlyToDate(today);
    d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  }, [today]);

  const draftsQ = useDeliveryRuns(rangeFrom, rangeTo, open);
  const draftRides = useMemo(
    () => (draftsQ.data ?? []).filter((r: DeliveryRun) => r.status === 'DRAFT'),
    [draftsQ.data],
  );

  const [draftTarget, setDraftTarget] = useState<'new' | string>('new');
  const loadedDraftId = draftTarget === 'new' ? null : draftTarget;
  const existingRunQ = useDeliveryRun(loadedDraftId);

  const [rows, setRows] = useState<PickRow[]>([]);
  const [notes, setNotes] = useState('');
  const [runDate, setRunDate] = useState(() => dateOnlyFromDate(new Date()));
  const [plannedDepartLocal, setPlannedDepartLocal] = useState(() => toDateTimeLocalValue(new Date()));
  const [rideName, setRideName] = useState('');

  const [sessionId, setSessionId] = useState(0);
  const lastInitSession = useRef(-1);

  useEffect(() => {
    if (open) {
      setSessionId((s) => s + 1);
      setDraftTarget(preset?.draftRunId ?? 'new');
    }
  }, [open, preset?.salesOrderId, preset?.preselectLineIds?.join(','), preset?.draftRunId]);

  useEffect(() => {
    if (!open) {
      lastInitSession.current = -1;
      return;
    }
    if (!openShipments.data) return;
    if (draftTarget !== 'new' && existingRunQ.isLoading) return;
    if (draftTarget !== 'new' && existingRunQ.data?.status !== 'DRAFT') return;
    if (lastInitSession.current === sessionId) return;
    lastInitSession.current = sessionId;

    const existing = draftTarget === 'new' ? null : existingRunQ.data ?? null;
    setRows(buildRowsFromShipments(openShipments.data, preset, existing));
    const sched = scheduleFromRun(existing);
    setRunDate(sched.runDate);
    setPlannedDepartLocal(sched.plannedDepartLocal);
    setNotes(existing?.notes?.trim() ?? '');
    setRideName(existing ? rideDisplayName(existing) : '');
  }, [
    open,
    sessionId,
    openShipments.data,
    preset,
    draftTarget,
    existingRunQ.data,
    existingRunQ.isLoading,
  ]);

  const pickDraft = (id: 'new' | string) => {
    lastInitSession.current = -1;
    setDraftTarget(id);
    if (id === 'new') setRideName('');
    setSessionId((s) => s + 1);
  };

  const selected = useMemo(() => rows.filter((r) => r.selected && Number(r.shipQty) > 0), [rows]);
  const rideSummary = useMemo(() => {
    const customers = new Set(selected.map((r) => r.customerName));
    return { lineCount: selected.length, customerCount: customers.size };
  }, [selected]);

  const buildPayload = () => {
    const existing = draftTarget === 'new' ? null : existingRunQ.data ?? null;
    const vehicle = vehiclePayloadFromExisting(
      existing,
      plannedDepartLocal,
    );
    const lineInputs = mergeRideLines(existing?.lines, selected, vehicle.code);
    const base = {
      runDate,
      notes: notes.trim() || undefined,
      vehicles: [vehicle],
      lines: lineInputs,
    };
    if (draftTarget === 'new') {
      return { ...base, rideName: rideName.trim() };
    }
    return base;
  };

  const toggleLine = useCallback((lineId: string) => {
    setRows((prev) =>
      prev.map((x) => (x.salesOrderLineId === lineId ? { ...x, selected: !x.selected } : x)),
    );
  }, []);

  const setLineQty = useCallback((lineId: string, qty: string) => {
    setRows((prev) =>
      prev.map((x) => (x.salesOrderLineId === lineId ? { ...x, shipQty: qty } : x)),
    );
  }, []);

  const fillMax = useCallback((lineId: string, max: number) => {
    setRows((prev) =>
      prev.map((x) =>
        x.salesOrderLineId === lineId ? { ...x, shipQty: String(max), selected: true } : x,
      ),
    );
  }, []);

  const setLineTentativeReach = useCallback((lineId: string, value: string) => {
    setRows((prev) =>
      prev.map((x) => (x.salesOrderLineId === lineId ? { ...x, tentativeReachLocal: value } : x)),
    );
  }, []);

  const selectAllOnOrder = () => {
    if (!preset?.salesOrderId) return;
    setRows((prev) =>
      prev.map((x) =>
        x.salesOrderId === preset.salesOrderId
          ? { ...x, selected: true, shipQty: String(x.remainingQty) }
          : x,
      ),
    );
  };

  const validateSelection = () => {
    if (selected.length === 0) {
      toast.error('Select at least one line to add');
      return false;
    }
    for (const r of selected) {
      const qty = Number(r.shipQty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > r.remainingQty + 0.0001) {
        toast.error(`Invalid qty for ${r.itemName}`);
        return false;
      }
    }
    if (!parseDateTimeLocalValue(plannedDepartLocal)) {
      toast.error('Set a valid planned departure');
      return false;
    }
    if (draftTarget === 'new' && !rideName.trim()) {
      toast.error('Enter a ride name (e.g. Morning Vijayawada)');
      return false;
    }
    return true;
  };

  const addToRide = async () => {
    if (!validateSelection()) return;
    await run(async () => {
      try {
        const payload = buildPayload();
        const saved =
          draftTarget !== 'new'
            ? await updateRun.mutateAsync({ id: draftTarget, ...payload })
            : await createRun.mutateAsync(payload);
        toast.success(`Added to ${rideDisplayName(saved)}. Start it from the ride board.`);
        onClose();
      } catch (e) {
        toast.error(errorMessageFromUnknown(e, 'Could not save ride'));
      }
    });
  };

  const linesBlock =
    openShipments.isLoading && !openShipments.data ? (
      <Text className="text-xs text-muted py-4">Loading open lines…</Text>
    ) : rows.length === 0 ? (
      <Text className="text-xs text-muted py-4">No confirmed order lines with remaining quantity.</Text>
    ) : (
      <View className="gap-1 pb-2">
        {rows.map((r) => (
          <DispatchLineRow
            key={r.salesOrderLineId}
            row={r}
            onToggle={toggleLine}
            onQty={setLineQty}
            onFillMax={fillMax}
            onTentativeReach={setLineTentativeReach}
          />
        ))}
      </View>
    );

  return (
    <Modal visible={open} transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={busy ? undefined : onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1"
      >
        <Pressable
          className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
          onPress={busy ? undefined : onClose}
        >
          <Pressable
            className={`bg-card flex-col overflow-hidden min-h-0 ${
              isPhone ? 'rounded-t-2xl max-h-[94%] w-full flex-1' : 'rounded-2xl w-full max-w-5xl max-h-[92vh]'
            }`}
            style={{
              maxHeight: sheetMaxHeight,
              ...(sheetMinHeight != null ? { minHeight: sheetMinHeight } : {}),
            }}
            onPress={(e) => e.stopPropagation()}
          >
            <BusyOverlay visible={busy} />
            <View className="px-4 pt-4 pb-2 shrink-0">
              <Text className="text-lg font-bold text-text">
                {preset?.mailroomContext ? 'Plan dispatch' : 'Add to ride'}
              </Text>
              {preset?.mailroomContext ? (
                <Text className="text-xs text-muted mt-1 leading-4">
                  {[preset.mailroomContext.poLabel, preset.mailroomContext.customerName]
                    .filter(Boolean)
                    .join(' · ')}
                  {preset.mailroomContext.dropTargetLabel
                    ? ` → ${preset.mailroomContext.dropTargetLabel}`
                    : ''}
                </Text>
              ) : (
                <Text className="text-xs text-muted mt-1">
                  Pick a draft ride or start a new one, choose lines, and set ride date and planned
                  departure. Assign the lorry and start the ride on the ride board.
                </Text>
              )}
            </View>

            <ScrollView
              className="px-4 flex-1 min-h-0"
              keyboardShouldPersistTaps="always"
              nestedScrollEnabled
              contentContainerStyle={{ paddingBottom: 16 }}
              style={{ flex: 1, minHeight: 0 }}
            >
              <Text className="text-sm font-semibold text-text mb-2">Select ride</Text>
              {draftsQ.isError ? (
                <View className="mb-2 p-3 rounded-xl border border-destructive/40 bg-destructive/5">
                  <Text className="text-xs text-destructive">
                    Could not load draft rides. If this started right after a deploy, run database
                    migrations on the enterprise backend, then refresh.
                  </Text>
                </View>
              ) : null}
              <Pressable
                onPress={() => pickDraft('new')}
                className={`p-3 rounded-xl border mb-2 ${
                  draftTarget === 'new' ? 'border-primary bg-primary/5' : 'border-border'
                }`}
              >
                <Text className="text-sm font-semibold text-text">New ride</Text>
                <Text className="text-[11px] text-muted mt-0.5">Name the ride once, then set date below</Text>
              </Pressable>
              {draftRides.map((d: DeliveryRun) => {
                const depart = d.vehicles[0]?.plannedDepartAt;
                return (
                  <Pressable
                    key={d.id}
                    onPress={() => pickDraft(d.id)}
                    className={`p-3 rounded-xl border mb-2 ${
                      draftTarget === d.id ? 'border-primary bg-primary/5' : 'border-border'
                    }`}
                  >
                    <Text className="text-sm font-semibold text-text">{rideDisplayName(d)}</Text>
                    <Text className="text-[11px] text-muted mt-0.5">
                      {d.runNumber} · {d.lines.length} line(s) · {d.runDate?.slice(0, 10)}
                      {depart ? ` · depart ${formatDateTimeLabel(depart)}` : ''}
                    </Text>
                  </Pressable>
                );
              })}

              {draftTarget === 'new' ? (
                <>
                  <Text className="text-[11px] text-muted mb-1 mt-2">Ride name</Text>
                  <TextInput
                    className="border border-border rounded-lg px-3 py-2 text-sm text-text mb-2"
                    value={rideName}
                    onChangeText={setRideName}
                    placeholder="e.g. Morning Vijayawada · Godown 1"
                    maxLength={80}
                  />
                </>
              ) : (
                <View className="mt-2 mb-2 p-3 rounded-lg border border-border/60 bg-surface">
                  <Text className="text-[11px] text-muted">Ride name</Text>
                  <Text className="text-sm font-semibold text-text mt-0.5">{rideName}</Text>
                  <Text className="text-[10px] text-muted mt-1">Set when the ride was created — cannot be changed.</Text>
                </View>
              )}

              <Text className="text-[11px] text-muted mb-1 mt-2">Ride date</Text>
              <TextInput
                className="border border-border rounded-lg px-3 py-2 text-sm text-text mb-2"
                value={runDate}
                onChangeText={setRunDate}
                placeholder="YYYY-MM-DD"
              />
              <Text className="text-[11px] text-muted mb-1">Planned departure</Text>
              {Platform.OS === 'web' ? (
                <input
                  type="datetime-local"
                  value={plannedDepartLocal}
                  onChange={(e) => setPlannedDepartLocal(e.target.value)}
                  style={{
                    borderWidth: 1,
                    borderRadius: 8,
                    padding: 8,
                    marginBottom: 8,
                    width: '100%',
                    boxSizing: 'border-box',
                  }}
                />
              ) : (
                <TextInput
                  className="border border-border rounded-lg px-3 py-2 text-sm text-text mb-2"
                  value={plannedDepartLocal}
                  onChangeText={setPlannedDepartLocal}
                  placeholder="YYYY-MM-DDTHH:mm"
                />
              )}
              <TextInput
                className="border border-border rounded-lg px-3 py-2 text-sm text-text mb-4"
                placeholder="Notes (optional)"
                value={notes}
                onChangeText={setNotes}
              />

              <View className="flex-row items-center justify-between mb-2">
                <Text className="text-sm font-semibold text-text">Lines to ship</Text>
                {preset?.salesOrderId ? (
                  <Button label="Select all on order" variant="ghost" size="sm" onPress={selectAllOnOrder} />
                ) : null}
              </View>
              {linesBlock}
            </ScrollView>

            <View className="shrink-0 px-4 pb-4 pt-3 border-t border-border gap-2 bg-card">
              {rideSummary.lineCount > 0 ? (
                <Text className="text-[11px] text-muted text-center">
                  {rideSummary.customerCount} customer{rideSummary.customerCount === 1 ? '' : 's'} ·{' '}
                  {rideSummary.lineCount} line{rideSummary.lineCount === 1 ? '' : 's'}
                </Text>
              ) : null}
              <Button
                label={`Add to ride (${selected.length} line${selected.length === 1 ? '' : 's'})`}
                variant="accent"
                disabled={busy}
                onPress={() => void addToRide()}
              />
              <Button label="Cancel" variant="secondary" disabled={busy} onPress={onClose} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}