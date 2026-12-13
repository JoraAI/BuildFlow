/**
 * Ride-first dispatch: one lorry per ride, lines from open orders, always via delivery run API.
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
import { useRouter } from 'expo-router';
import { Button, BusyOverlay, useBusy, toast } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { useWarehouses, type Warehouse } from '@/services/warehouse.queries';
import {
  useOpenShipments,
  useCreateDeliveryRun,
  useUpdateDeliveryRun,
  useDispatchDeliveryRun,
  useDeliveryRunConflicts,
  useDeliveryRuns,
  useDeliveryRun,
  type DeliveryRun,
  type OpenShipmentLine,
} from '@/services/sales.queries';
import { useFleetVehicles, type FleetVehicle } from '@/services/fleet.queries';
import { dateOnlyFromDate, todayDateOnly } from '@/utils/date-field';
import { nowIso, parseDateTimeLocalValue, toDateTimeLocalValue } from '@/utils/datetime-field';
import { DispatchPostSuccess } from '@/components/inventory/DispatchPostSuccess';

type VehicleDraft = {
  code: string;
  label: string;
  driverName: string;
  fleetVehicleId?: string;
  transportMode: 'OWN' | 'THIRD_PARTY';
  transporterName: string;
  plannedDepartLocal: string;
};
type PickRow = OpenShipmentLine & {
  shipQty: string;
  selected: boolean;
  tentativeReachLocal: string;
};

export type DispatchSheetPreset = {
  salesOrderId?: string;
  preselectLineIds?: string[];
  qtyByLineId?: Record<string, string>;
  draftRunId?: string;
};

function estimateRideSummary(lines: PickRow[]) {
  const active = lines.filter((r) => r.selected && Number(r.shipQty) > 0);
  const customers = new Set(active.map((r) => r.customerName));
  return {
    lineCount: active.length,
    customerCount: customers.size,
    challanCount: customers.size,
  };
}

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

function defaultVehicleDraft(): VehicleDraft {
  const now = new Date();
  return {
    code: 'V1',
    label: 'Truck 1',
    driverName: '',
    transportMode: 'OWN',
    transporterName: '',
    plannedDepartLocal: toDateTimeLocalValue(now),
  };
}

function vehicleDraftFromRun(run: DeliveryRun | null | undefined): VehicleDraft {
  const v = run?.vehicles?.[0];
  if (!v) return defaultVehicleDraft();
  return {
    code: v.code || 'V1',
    label: v.label || v.fleetVehicle?.registrationNumber || 'Truck 1',
    driverName: v.driverName ?? '',
    fleetVehicleId: v.fleetVehicleId ?? undefined,
    transportMode: v.transportMode === 'THIRD_PARTY' ? 'THIRD_PARTY' : 'OWN',
    transporterName: v.transporterName ?? '',
    plannedDepartLocal: v.plannedDepartAt
      ? toDateTimeLocalValue(new Date(v.plannedDepartAt))
      : toDateTimeLocalValue(new Date()),
  };
}

export function DispatchSheet({
  open,
  onClose,
  preset,
  onInvoiceChallan,
  onViewChallans,
}: {
  open: boolean;
  onClose: () => void;
  preset?: DispatchSheetPreset | null;
  onInvoiceChallan?: (challan: {
    id: string;
    dcNumber: string;
    customerName: string;
    status: string;
  }) => void;
  onViewChallans?: () => void;
}) {
  const router = useRouter();
  const { isPhone, height: viewportHeight } = useViewport();
  const sheetMaxHeight = isPhone ? viewportHeight * 0.94 : viewportHeight * 0.92;
  const sheetMinHeight = isPhone ? undefined : Math.min(viewportHeight * 0.72, 640);
  const { busy, run } = useBusy();
  const openShipments = useOpenShipments(open, { refetchOnWindowFocus: false });
  const createRun = useCreateDeliveryRun();
  const updateRun = useUpdateDeliveryRun();
  const dispatchRun = useDispatchDeliveryRun();
  const { data: warehouses } = useWarehouses();
  const fleetQ = useFleetVehicles(true);

  const today = todayDateOnly();
  const draftsQ = useDeliveryRuns(today, today, open);
  const draftRides = useMemo(
    () => (draftsQ.data ?? []).filter((r: DeliveryRun) => r.status === 'DRAFT'),
    [draftsQ.data],
  );

  const [draftTarget, setDraftTarget] = useState<'new' | string>('new');
  const loadedDraftId = draftTarget === 'new' ? null : draftTarget;
  const existingRunQ = useDeliveryRun(loadedDraftId);

  const [lorry, setLorry] = useState<VehicleDraft>(defaultVehicleDraft());
  const [rows, setRows] = useState<PickRow[]>([]);
  const [locationId, setLocationId] = useState<string | undefined>();
  const [notes, setNotes] = useState('');
  const [runDate, setRunDate] = useState(() => dateOnlyFromDate(new Date()));
  const [dispatchAtLocal, setDispatchAtLocal] = useState(() => toDateTimeLocalValue(new Date()));
  const [successRun, setSuccessRun] = useState<DeliveryRun | null>(null);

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
    setLorry(vehicleDraftFromRun(existing));
    setNotes(existing?.notes?.trim() ?? '');
    setRunDate(existing?.runDate?.slice(0, 10) ?? dateOnlyFromDate(new Date()));
    setDispatchAtLocal(toDateTimeLocalValue(new Date()));
    setSuccessRun(null);
    const defaultWh = warehouses?.find((w: Warehouse) => w.isDefault)?.id ?? warehouses?.[0]?.id;
    setLocationId(defaultWh);
  }, [
    open,
    sessionId,
    openShipments.data,
    warehouses,
    preset,
    draftTarget,
    existingRunQ.data,
    existingRunQ.isLoading,
  ]);

  const selected = useMemo(() => rows.filter((r) => r.selected && Number(r.shipQty) > 0), [rows]);
  const rideSummary = useMemo(() => estimateRideSummary(rows), [rows]);

  const conflictProbe = useMemo(() => {
    if (!lorry.fleetVehicleId) return null;
    const depart = parseDateTimeLocalValue(lorry.plannedDepartLocal);
    if (!depart) return null;
    const end = new Date(depart.getTime() + 4 * 3600000);
    return {
      fleetVehicleId: lorry.fleetVehicleId,
      from: depart.toISOString(),
      to: end.toISOString(),
      excludeRunId: draftTarget === 'new' ? undefined : draftTarget,
    };
  }, [lorry.fleetVehicleId, lorry.plannedDepartLocal, draftTarget]);
  const conflictsQ = useDeliveryRunConflicts(open ? conflictProbe : null);

  const applyFleet = (fleetId: string) => {
    const fleet = fleetQ.data?.find((f: FleetVehicle) => f.id === fleetId);
    if (!fleet) return;
    setLorry((prev) => ({
      ...prev,
      fleetVehicleId: fleet.id,
      label: fleet.displayName?.trim() || fleet.registrationNumber,
      driverName: fleet.defaultDriverName ?? prev.driverName,
      transportMode: fleet.ownership === 'HIRED_STANDING' ? 'THIRD_PARTY' : 'OWN',
      transporterName: fleet.transporterName ?? prev.transporterName,
    }));
  };

  const buildPayload = () => ({
    runDate,
    notes: notes.trim() || undefined,
    vehicles: [
      {
        code: lorry.code,
        label: lorry.label.trim() || lorry.code,
        driverName: lorry.driverName.trim() || null,
        fleetVehicleId: lorry.fleetVehicleId,
        transportMode: lorry.transportMode,
        transporterName: lorry.transporterName.trim() || null,
        plannedDepartAt: parseDateTimeLocalValue(lorry.plannedDepartLocal)?.toISOString(),
      },
    ],
    lines: selected.map((r) => ({
      salesOrderLineId: r.salesOrderLineId,
      quantity: Number(r.shipQty),
      vehicleCode: lorry.code,
      tentativeDeliveryAt: parseDateTimeLocalValue(r.tentativeReachLocal)?.toISOString(),
    })),
  });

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
      toast.error('Select at least one line to ship');
      return false;
    }
    for (const r of selected) {
      const qty = Number(r.shipQty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > r.remainingQty + 0.0001) {
        toast.error(`Invalid qty for ${r.itemName}`);
        return false;
      }
    }
    if (lorry.transportMode === 'THIRD_PARTY' && !lorry.transporterName.trim()) {
      toast.error('Transporter name required for hired transport');
      return false;
    }
    return true;
  };

  const persistRide = async () => {
    const payload = buildPayload();
    if (draftTarget !== 'new') {
      return updateRun.mutateAsync({ id: draftTarget, ...payload });
    }
    return createRun.mutateAsync(payload);
  };

  const saveDraft = async () => {
    if (!validateSelection()) return;
    await run(async () => {
      const saved = await persistRide();
      toast.success(`Draft ride ${saved.runNumber} saved`);
      onClose();
    });
  };

  const submit = async () => {
    if (!validateSelection()) return;
    const dispatchedAt = parseDateTimeLocalValue(dispatchAtLocal)?.toISOString() ?? nowIso();
    await run(async () => {
      const saved = await persistRide();
      const dispatched = await dispatchRun.mutateAsync({ id: saved.id, locationId, dispatchedAt });
      const challanCount = dispatched.challans?.length ?? rideSummary.challanCount;
      toast.success(
        `Ride ${dispatched.runNumber} started · ${challanCount} challan${challanCount === 1 ? '' : 's'}`,
      );
      setSuccessRun(dispatched);
    });
  };

  const goManageFleet = () => {
    onClose();
    router.push('/inventory/fleet' as never);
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

  const dispatchFields = (
    <View className="mt-4 pt-3 border-t border-border gap-2">
      <View className="mb-1">
        <Text className="text-xs font-semibold text-muted mb-1">Dispatch from warehouse</Text>
        {(warehouses?.length ?? 0) === 0 ? (
          <Text className="text-xs text-muted">Default store</Text>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {warehouses!.map((w: Warehouse) => (
              <Pressable
                key={w.id}
                onPress={() => setLocationId(w.id)}
                className={`mr-2 px-2 py-1 rounded-md border ${
                  locationId === w.id ? 'border-primary bg-primary/10' : 'border-border'
                }`}
              >
                <Text className="text-xs text-text">{w.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
      <Text className="text-[11px] text-muted mb-1">Ride date</Text>
      <TextInput
        className="border border-border rounded-lg px-3 py-2 text-sm text-text mb-2"
        value={runDate}
        onChangeText={setRunDate}
        placeholder="YYYY-MM-DD"
      />
      <Text className="text-[11px] text-muted mb-1">
        Start time (when the lorry left; defaults to now)
      </Text>
      {Platform.OS === 'web' ? (
        <input
          type="datetime-local"
          value={dispatchAtLocal}
          onChange={(e) => setDispatchAtLocal(e.target.value)}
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
          value={dispatchAtLocal}
          onChangeText={setDispatchAtLocal}
          placeholder="YYYY-MM-DDTHH:mm"
        />
      )}
      <TextInput
        className="border border-border rounded-lg px-3 py-2 text-sm text-text"
        placeholder="Notes (optional)"
        value={notes}
        onChangeText={setNotes}
      />
    </View>
  );

  const footer = (
    <View className="shrink-0 pt-3 border-t border-border gap-2 bg-card">
      {rideSummary.lineCount > 0 ? (
        <Text className="text-[11px] text-muted text-center">
          {rideSummary.customerCount} customer{rideSummary.customerCount === 1 ? '' : 's'} ·{' '}
          {rideSummary.challanCount} challan{rideSummary.challanCount === 1 ? '' : 's'}
        </Text>
      ) : null}
      <Button
        label={`Start ride (${selected.length} line${selected.length === 1 ? '' : 's'})`}
        variant="accent"
        disabled={busy}
        onPress={() => void submit()}
      />
      <Button
        label="Save draft ride"
        variant="secondary"
        disabled={busy}
        onPress={() => void saveDraft()}
      />
      <Button label="Cancel" variant="secondary" disabled={busy} onPress={onClose} />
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
              <Text className="text-lg font-bold text-text">Plan ride</Text>
              <Text className="text-xs text-muted mt-1">
                Choose a draft ride or start new, pick the lorry and driver for this ride, select lines,
                then start the ride or save a draft.
              </Text>
            </View>

            <ScrollView
              className="px-4 flex-1 min-h-0"
              keyboardShouldPersistTaps="always"
              nestedScrollEnabled
              contentContainerStyle={{ paddingBottom: 16 }}
              style={{ flex: 1, minHeight: 0 }}
            >
              <Text className="text-sm font-semibold text-text mb-1">Add to ride</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-3">
                <Pressable
                  onPress={() => {
                    lastInitSession.current = -1;
                    setDraftTarget('new');
                    setSessionId((s) => s + 1);
                  }}
                  className={`mr-2 px-3 py-2 rounded-lg border ${
                    draftTarget === 'new' ? 'border-primary bg-primary/10' : 'border-border'
                  }`}
                >
                  <Text className="text-xs font-semibold text-text">New ride</Text>
                </Pressable>
                {draftRides.map((d: DeliveryRun) => (
                  <Pressable
                    key={d.id}
                    onPress={() => {
                      lastInitSession.current = -1;
                      setDraftTarget(d.id);
                      setSessionId((s) => s + 1);
                    }}
                    className={`mr-2 px-3 py-2 rounded-lg border ${
                      draftTarget === d.id ? 'border-primary bg-primary/10' : 'border-border'
                    }`}
                  >
                    <Text className="text-xs font-semibold text-text">{d.runNumber}</Text>
                    <Text className="text-[10px] text-muted">{d.lines.length} line(s)</Text>
                  </Pressable>
                ))}
              </ScrollView>

              <View className="flex-row items-center justify-between mb-2">
                <Text className="text-sm font-semibold text-text">Lines to ship</Text>
                {preset?.salesOrderId ? (
                  <Button label="Select all on order" variant="ghost" size="sm" onPress={selectAllOnOrder} />
                ) : null}
              </View>
              {linesBlock}

              <View className="flex-row items-center justify-between mb-2 mt-4">
                <View className="flex-1 mr-2">
                  <Text className="text-sm font-semibold text-text">Lorry for this ride</Text>
                  <Text className="text-[11px] text-muted">
                    Vehicle is tagged to this ride. Change the driver here if someone else is driving today.
                  </Text>
                </View>
                <Button label="Manage fleet" variant="ghost" size="sm" onPress={goManageFleet} />
              </View>
              {(fleetQ.data ?? []).length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-2">
                  {(fleetQ.data ?? []).map((f: FleetVehicle) => (
                    <Pressable
                      key={f.id}
                      onPress={() => applyFleet(f.id)}
                      className={`mr-2 px-2 py-1 rounded-md border ${
                        lorry.fleetVehicleId === f.id ? 'border-primary bg-primary/10' : 'border-border'
                      }`}
                    >
                      <Text className="text-[10px] text-text">{f.registrationNumber}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}
              {conflictsQ.data && conflictsQ.data.length > 0 ? (
                <Text className="text-[11px] text-warning mb-2">
                  Same lorry may overlap {conflictsQ.data[0]!.runNumber} (
                  {formatConflictWindow(conflictsQ.data[0]!)})
                </Text>
              ) : null}
              <View className="mb-3 p-2 rounded-lg border border-border/60">
                <TextInput
                  className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
                  value={lorry.label}
                  onChangeText={(t) => setLorry((prev) => ({ ...prev, label: t }))}
                  placeholder="Lorry / plate"
                />
                <View className="flex-row flex-wrap gap-2 mb-2">
                  <Pressable
                    onPress={() =>
                      setLorry((prev) => ({ ...prev, transportMode: 'OWN', transporterName: '' }))
                    }
                    className={`px-2 py-1 rounded-md border ${lorry.transportMode === 'OWN' ? 'border-primary bg-primary/10' : 'border-border'}`}
                  >
                    <Text className="text-[10px]">Own lorry</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setLorry((prev) => ({ ...prev, transportMode: 'THIRD_PARTY' }))}
                    className={`px-2 py-1 rounded-md border ${lorry.transportMode === 'THIRD_PARTY' ? 'border-primary bg-primary/10' : 'border-border'}`}
                  >
                    <Text className="text-[10px]">Hired transport</Text>
                  </Pressable>
                </View>
                {lorry.transportMode === 'THIRD_PARTY' ? (
                  <TextInput
                    className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
                    value={lorry.transporterName}
                    onChangeText={(t) => setLorry((prev) => ({ ...prev, transporterName: t }))}
                    placeholder="Transporter name"
                  />
                ) : null}
                <Text className="text-[11px] font-semibold text-muted mb-1">Driver for this ride</Text>
                <TextInput
                  className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
                  value={lorry.driverName}
                  onChangeText={(t) => setLorry((prev) => ({ ...prev, driverName: t }))}
                  placeholder="Driver name"
                />
                <Text className="text-[10px] text-muted mb-1">Planned departure</Text>
                {Platform.OS === 'web' ? (
                  <input
                    type="datetime-local"
                    value={lorry.plannedDepartLocal}
                    onChange={(e) => setLorry((prev) => ({ ...prev, plannedDepartLocal: e.target.value }))}
                    style={{ borderWidth: 1, borderRadius: 8, padding: 6, width: '100%' }}
                  />
                ) : (
                  <TextInput
                    className="border border-border rounded-lg px-2 py-1.5 text-sm text-text"
                    value={lorry.plannedDepartLocal}
                    onChangeText={(t) => setLorry((prev) => ({ ...prev, plannedDepartLocal: t }))}
                  />
                )}
              </View>
              {dispatchFields}
            </ScrollView>
            <View className="px-4 pb-4 shrink-0">{footer}</View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
      <DispatchPostSuccess
        run={successRun}
        open={Boolean(successRun)}
        onClose={() => {
          setSuccessRun(null);
          onClose();
        }}
        onInvoiceChallan={(challan) => {
          setSuccessRun(null);
          onClose();
          onInvoiceChallan?.(challan);
        }}
        onViewChallans={() => {
          setSuccessRun(null);
          onClose();
          onViewChallans?.();
        }}
        onPlanAnother={() => {
          setSuccessRun(null);
          lastInitSession.current = -1;
          setSessionId((s) => s + 1);
        }}
      />
    </Modal>
  );
}

function formatConflictWindow(c: { windowStart: string; windowEnd: string }): string {
  const a = new Date(c.windowStart);
  const b = new Date(c.windowEnd);
  return `${a.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}–${b.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
}