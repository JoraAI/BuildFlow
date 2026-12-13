/**
 * Trip-first dispatch: partial qty, vehicles always on, always via delivery run API.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  ScrollView,
  TextInput,
  FlatList,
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
  useDispatchDeliveryRun,
  useDeliveryRunConflicts,
  type DeliveryRun,
  type OpenShipmentLine,
} from '@/services/sales.queries';
import { useFleetVehicles, type FleetVehicle } from '@/services/fleet.queries';
import { dateOnlyFromDate } from '@/utils/date-field';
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
  vehicleCode: string;
  tentativeReachLocal: string;
};

export type DispatchSheetPreset = {
  salesOrderId?: string;
  preselectLineIds?: string[];
  qtyByLineId?: Record<string, string>;
};

function estimateTripSummary(lines: PickRow[]) {
  const active = lines.filter((r) => r.selected && Number(r.shipQty) > 0);
  const challanKeys = new Set(active.map((r) => `${r.customerId ?? r.customerName}::${r.vehicleCode}`));
  const customers = new Set(active.map((r) => r.customerName));
  return {
    lineCount: active.length,
    customerCount: customers.size,
    challanCount: challanKeys.size,
  };
}

type LineRowProps = {
  row: PickRow;
  tableMode: boolean;
  vehicles: VehicleDraft[];
  onToggle: (lineId: string) => void;
  onQty: (lineId: string, qty: string) => void;
  onVehicle: (lineId: string, code: string) => void;
  onFillMax: (lineId: string, max: number) => void;
  onTentativeReach: (lineId: string, value: string) => void;
};

const DispatchLineRow = memo(function DispatchLineRow({
  row: r,
  tableMode,
  vehicles,
  onToggle,
  onQty,
  onVehicle,
  onFillMax,
  onTentativeReach,
}: LineRowProps) {
  const qtyNum = Number(r.shipQty);
  const qtyInvalid =
    r.selected &&
    (!Number.isFinite(qtyNum) || qtyNum <= 0 || qtyNum > r.remainingQty + 0.0001);

  const checkbox = (
    <Pressable
      onPress={() => onToggle(r.salesOrderLineId)}
      hitSlop={8}
      className={`w-6 h-6 rounded-md border items-center justify-center ${
        r.selected ? 'border-primary bg-primary' : 'border-border bg-card'
      }`}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: r.selected }}
    >
      {r.selected ? <Ionicons name="checkmark" size={16} color="#fff" /> : null}
    </Pressable>
  );

  const qtyBlock = (
    <View className="flex-row items-center gap-1">
      <TextInput
        className={`border rounded-lg px-2 py-1 text-sm text-text bg-card ${
          qtyInvalid ? 'border-danger' : 'border-border'
        } ${tableMode ? 'w-20' : 'w-24'}`}
        keyboardType="decimal-pad"
        value={r.shipQty}
        editable={r.selected}
        onChangeText={(t) => onQty(r.salesOrderLineId, t)}
      />
      <Pressable
        onPress={() => onFillMax(r.salesOrderLineId, r.remainingQty)}
        disabled={!r.selected}
        className="px-2 py-1 rounded-md border border-border"
      >
        <Text className="text-[10px] font-semibold text-muted">Max</Text>
      </Pressable>
    </View>
  );

  const vehicleBlock = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} className="max-w-full">
      {vehicles.map((v) => (
        <Pressable
          key={v.code}
          onPress={() => onVehicle(r.salesOrderLineId, v.code)}
          disabled={!r.selected}
          className={`mr-1 px-2 py-1 rounded-md border ${
            r.vehicleCode === v.code ? 'border-primary bg-primary/10' : 'border-border'
          }`}
        >
          <Text className="text-[10px] text-text">{v.label.trim() || v.code}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );

  if (tableMode) {
    return (
      <View
        className={`flex-row items-center gap-2 py-2 border-b border-border/40 ${
          r.selected ? 'bg-primary/5' : ''
        }`}
      >
        <View className="w-8">{checkbox}</View>
        <View className="flex-[1.4] min-w-0">
          <Text className="text-xs font-semibold text-text" numberOfLines={1}>
            {r.customerName} · {r.soNumber}
          </Text>
          <Text className="text-[11px] text-muted" numberOfLines={1}>
            {r.itemName}
          </Text>
        </View>
        <Text className="w-14 text-xs text-muted text-right">
          {r.remainingQty} {r.unit}
        </Text>
        <View className="w-28">{qtyBlock}</View>
        <View className="flex-1 min-w-[100px]">{vehicleBlock}</View>
      </View>
    );
  }

  return (
    <View
      className={`mb-2 p-3 rounded-xl border ${r.selected ? 'border-primary bg-primary/5' : 'border-border'}`}
    >
      <View className="flex-row items-start gap-2">
        {checkbox}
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
            {qtyBlock}
          </View>
          <View>
            <Text className="text-[11px] text-muted mb-1">Vehicle</Text>
            {vehicleBlock}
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
): PickRow[] {
  const scoped = preset?.salesOrderId ? list.filter((l) => l.salesOrderId === preset.salesOrderId) : list;
  const preselect = new Set(preset?.preselectLineIds ?? []);
  return scoped.map((l) => {
    const qtyOverride = preset?.qtyByLineId?.[l.salesOrderLineId];
    return {
      ...l,
      shipQty: qtyOverride?.trim() ? qtyOverride : String(l.remainingQty),
      selected: preset?.preselectLineIds?.length
        ? preselect.has(l.salesOrderLineId)
        : Boolean(preset?.salesOrderId),
      vehicleCode: 'V1',
      tentativeReachLocal: '',
    };
  });
}

function defaultVehicleDraft(code = 'V1', label = 'Truck 1'): VehicleDraft {
  const now = new Date();
  return {
    code,
    label,
    driverName: '',
    transportMode: 'OWN',
    transporterName: '',
    plannedDepartLocal: toDateTimeLocalValue(now),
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
  const { isPhone, isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const { busy, run } = useBusy();
  const openShipments = useOpenShipments(open, { refetchOnWindowFocus: false });
  const createRun = useCreateDeliveryRun();
  const dispatchRun = useDispatchDeliveryRun();
  const { data: warehouses } = useWarehouses();
  const fleetQ = useFleetVehicles(true);

  const [vehicles, setVehicles] = useState<VehicleDraft[]>([defaultVehicleDraft()]);
  const [rows, setRows] = useState<PickRow[]>([]);
  const [locationId, setLocationId] = useState<string | undefined>();
  const [notes, setNotes] = useState('');
  const [runDate, setRunDate] = useState(() => dateOnlyFromDate(new Date()));
  const [dispatchAtLocal, setDispatchAtLocal] = useState(() => toDateTimeLocalValue(new Date()));
  const [successRun, setSuccessRun] = useState<DeliveryRun | null>(null);

  const [sessionId, setSessionId] = useState(0);
  const lastInitSession = useRef(-1);

  useEffect(() => {
    if (open) setSessionId((s) => s + 1);
  }, [open, preset?.salesOrderId, preset?.preselectLineIds?.join(',')]);

  useEffect(() => {
    if (!open) {
      lastInitSession.current = -1;
      return;
    }
    if (!openShipments.data) return;
    if (lastInitSession.current === sessionId) return;
    lastInitSession.current = sessionId;
    setRows(buildRowsFromShipments(openShipments.data, preset));
    setVehicles([defaultVehicleDraft()]);
    setNotes('');
    setRunDate(dateOnlyFromDate(new Date()));
    setDispatchAtLocal(toDateTimeLocalValue(new Date()));
    setSuccessRun(null);
    const defaultWh = warehouses?.find((w: Warehouse) => w.isDefault)?.id ?? warehouses?.[0]?.id;
    setLocationId(defaultWh);
  }, [open, sessionId, openShipments.data, warehouses, preset]);

  const selected = useMemo(() => rows.filter((r) => r.selected && Number(r.shipQty) > 0), [rows]);
  const tripSummary = useMemo(() => estimateTripSummary(rows), [rows]);

  const primaryFleet = vehicles[0];
  const conflictProbe = useMemo(() => {
    if (!primaryFleet?.fleetVehicleId) return null;
    const depart = parseDateTimeLocalValue(primaryFleet.plannedDepartLocal);
    if (!depart) return null;
    const end = new Date(depart.getTime() + 4 * 3600000);
    return {
      fleetVehicleId: primaryFleet.fleetVehicleId,
      from: depart.toISOString(),
      to: end.toISOString(),
    };
  }, [primaryFleet?.fleetVehicleId, primaryFleet?.plannedDepartLocal]);
  const conflictsQ = useDeliveryRunConflicts(open ? conflictProbe : null);

  const addVehicle = () => {
    const n = vehicles.length + 1;
    const code = `V${n}`;
    setVehicles((prev) => [...prev, defaultVehicleDraft(code, `Truck ${n}`)]);
  };

  const applyFleetToVehicle = (idx: number, fleetId: string) => {
    const fleet = fleetQ.data?.find((f: FleetVehicle) => f.id === fleetId);
    if (!fleet) return;
    setVehicles((prev) =>
      prev.map((x, i) =>
        i === idx
          ? {
              ...x,
              fleetVehicleId: fleet.id,
              label: fleet.displayName?.trim() || fleet.registrationNumber,
              driverName: fleet.defaultDriverName ?? x.driverName,
              transportMode: fleet.ownership === 'HIRED_STANDING' ? 'THIRD_PARTY' : 'OWN',
              transporterName: fleet.transporterName ?? x.transporterName,
            }
          : x,
      ),
    );
  };

  const buildPayload = () => ({
    runDate,
    notes: notes.trim() || undefined,
    vehicles: vehicles.map((v) => ({
      code: v.code,
      label: v.label.trim() || v.code,
      driverName: v.driverName.trim() || null,
      fleetVehicleId: v.fleetVehicleId,
      transportMode: v.transportMode,
      transporterName: v.transporterName.trim() || null,
      plannedDepartAt: parseDateTimeLocalValue(v.plannedDepartLocal)?.toISOString(),
    })),
    lines: selected.map((r) => ({
      salesOrderLineId: r.salesOrderLineId,
      quantity: Number(r.shipQty),
      vehicleCode: r.vehicleCode,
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

  const setLineVehicle = useCallback((lineId: string, code: string) => {
    setRows((prev) =>
      prev.map((x) => (x.salesOrderLineId === lineId ? { ...x, vehicleCode: code } : x)),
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
    for (const v of vehicles) {
      if (v.transportMode === 'THIRD_PARTY' && !v.transporterName.trim()) {
        toast.error(`Transporter name required for hired transport (${v.label})`);
        return false;
      }
    }
    return true;
  };

  const saveDraft = async () => {
    if (!validateSelection()) return;
    await run(async () => {
      const created = await createRun.mutateAsync(buildPayload());
      toast.success(`Draft trip ${created.runNumber} saved`);
      onClose();
    });
  };

  const submit = async () => {
    if (!validateSelection()) return;
    const dispatchedAt = parseDateTimeLocalValue(dispatchAtLocal)?.toISOString() ?? nowIso();
    await run(async () => {
      const created = await createRun.mutateAsync(buildPayload());
      const dispatched = await dispatchRun.mutateAsync({ id: created.id, locationId, dispatchedAt });
      const challanCount = dispatched.challans?.length ?? tripSummary.challanCount;
      toast.success(
        `Trip ${dispatched.runNumber} dispatched · ${challanCount} challan${challanCount === 1 ? '' : 's'}`,
      );
      setSuccessRun(dispatched);
    });
  };

  const renderLine = useCallback(
    ({ item }: { item: PickRow }) => (
      <DispatchLineRow
        row={item}
        tableMode={tableMode}
        vehicles={vehicles}
        onToggle={toggleLine}
        onQty={setLineQty}
        onVehicle={setLineVehicle}
        onFillMax={fillMax}
        onTentativeReach={setLineTentativeReach}
      />
    ),
    [tableMode, vehicles, toggleLine, setLineQty, setLineVehicle, fillMax, setLineTentativeReach],
  );

  const listHeader = tableMode ? (
    <View className="flex-row items-center gap-2 pb-1 border-b border-border">
      <View className="w-8" />
      <Text className="flex-[1.4] text-[10px] font-bold text-muted uppercase">Order / item</Text>
      <Text className="w-14 text-[10px] font-bold text-muted uppercase text-right">Rem</Text>
      <Text className="w-28 text-[10px] font-bold text-muted uppercase">Qty</Text>
      <Text className="flex-1 text-[10px] font-bold text-muted uppercase">Vehicle</Text>
    </View>
  ) : null;

  const linesBlock =
    openShipments.isLoading ? (
      <Text className="text-xs text-muted py-4">Loading open lines…</Text>
    ) : rows.length === 0 ? (
      <Text className="text-xs text-muted py-4">No confirmed order lines with remaining quantity.</Text>
    ) : rows.length > 20 ? (
      <FlatList
        data={rows}
        keyExtractor={(item) => item.salesOrderLineId}
        renderItem={renderLine}
        ListHeaderComponent={listHeader}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        style={{ maxHeight: tableMode ? 360 : 320 }}
      />
    ) : (
      <View>
        {listHeader}
        {rows.map((r) => (
          <DispatchLineRow
            key={r.salesOrderLineId}
            row={r}
            tableMode={tableMode}
            vehicles={vehicles}
            onToggle={toggleLine}
            onQty={setLineQty}
            onVehicle={setLineVehicle}
            onFillMax={fillMax}
            onTentativeReach={setLineTentativeReach}
          />
        ))}
      </View>
    );

  const footer = (
    <View className="shrink-0 pt-3 mt-2 border-t border-border gap-2">
      {tripSummary.lineCount > 0 ? (
        <Text className="text-[11px] text-muted text-center">
          {tripSummary.customerCount} customer{tripSummary.customerCount === 1 ? '' : 's'} · ~
          {tripSummary.challanCount} challan{tripSummary.challanCount === 1 ? '' : 's'}
        </Text>
      ) : null}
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
      <Text className="text-[11px] text-muted mb-1">Trip date</Text>
      <TextInput
        className="border border-border rounded-lg px-3 py-2 text-sm text-text mb-2"
        value={runDate}
        onChangeText={setRunDate}
        placeholder="YYYY-MM-DD"
      />
      <Text className="text-[11px] text-muted mb-1">
        Dispatch date & time (when the vehicle left; defaults to now)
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
      <Button
        label={`Dispatch now (${selected.length} line${selected.length === 1 ? '' : 's'})`}
        variant="accent"
        disabled={busy}
        onPress={() => void submit()}
      />
      <Button
        label="Save draft trip"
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
            className={`bg-card flex-col ${
              isPhone ? 'rounded-t-2xl max-h-[94%] w-full' : 'rounded-2xl w-full max-w-5xl max-h-[92vh]'
            }`}
            onPress={(e) => e.stopPropagation()}
          >
            <BusyOverlay visible={busy} />
            <View className="px-4 pt-4 pb-2 shrink-0">
              <Text className="text-lg font-bold text-text">Dispatch trip</Text>
              <Text className="text-xs text-muted mt-1">
                Pick open lines for this Trip, choose transport, set tentative reach if needed, then dispatch or
                save a draft.
              </Text>
            </View>

            <ScrollView
              className="px-4 flex-shrink"
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              contentContainerStyle={{ paddingBottom: 8 }}
            >
              <View className="flex-row items-center justify-between mb-2">
                <View className="flex-1 mr-2">
                  <Text className="text-sm font-semibold text-text">Transport</Text>
                  <Text className="text-[11px] text-muted">
                    Own lorry: our vehicle and driver. Hired transport: enter transporter name and plate.
                  </Text>
                </View>
                <Button
                  label="Manage fleet"
                  variant="ghost"
                  size="sm"
                  onPress={() => router.push('/inventory/fleet' as never)}
                />
              </View>
              {(fleetQ.data ?? []).length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-2">
                  {(fleetQ.data ?? []).map((f: FleetVehicle) => (
                    <Pressable
                      key={f.id}
                      onPress={() => applyFleetToVehicle(0, f.id)}
                      className="mr-2 px-2 py-1 rounded-md border border-border"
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
              {vehicles.map((v, idx) => (
                <View key={v.code} className="mb-3 p-2 rounded-lg border border-border/60">
                  <View className="flex-row gap-2 items-center mb-2">
                    <Text className="text-xs text-muted w-8">{v.code}</Text>
                    <TextInput
                      className="flex-1 border border-border rounded-lg px-2 py-1.5 text-sm text-text"
                      value={v.label}
                      onChangeText={(t) =>
                        setVehicles((prev) => prev.map((x, i) => (i === idx ? { ...x, label: t } : x)))
                      }
                      placeholder="Lorry / plate"
                    />
                  </View>
                  <View className="flex-row flex-wrap gap-2 mb-2">
                    <Pressable
                      onPress={() =>
                        setVehicles((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, transportMode: 'OWN', transporterName: '' } : x,
                          ),
                        )
                      }
                      className={`px-2 py-1 rounded-md border ${v.transportMode === 'OWN' ? 'border-primary bg-primary/10' : 'border-border'}`}
                    >
                      <Text className="text-[10px]">Own lorry</Text>
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        setVehicles((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, transportMode: 'THIRD_PARTY' } : x)),
                        )
                      }
                      className={`px-2 py-1 rounded-md border ${v.transportMode === 'THIRD_PARTY' ? 'border-primary bg-primary/10' : 'border-border'}`}
                    >
                      <Text className="text-[10px]">Hired transport</Text>
                    </Pressable>
                  </View>
                  {v.transportMode === 'THIRD_PARTY' ? (
                    <TextInput
                      className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
                      value={v.transporterName}
                      onChangeText={(t) =>
                        setVehicles((prev) => prev.map((x, i) => (i === idx ? { ...x, transporterName: t } : x)))
                      }
                      placeholder="Transporter name"
                    />
                  ) : null}
                  <TextInput
                    className="border border-border rounded-lg px-2 py-1.5 text-sm text-text mb-2"
                    value={v.driverName}
                    onChangeText={(t) =>
                      setVehicles((prev) => prev.map((x, i) => (i === idx ? { ...x, driverName: t } : x)))
                    }
                    placeholder="Driver"
                  />
                  <Text className="text-[10px] text-muted mb-1">Planned departure</Text>
                  {Platform.OS === 'web' ? (
                    <input
                      type="datetime-local"
                      value={v.plannedDepartLocal}
                      onChange={(e) =>
                        setVehicles((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, plannedDepartLocal: e.target.value } : x)),
                        )
                      }
                      style={{ borderWidth: 1, borderRadius: 8, padding: 6, width: '100%' }}
                    />
                  ) : (
                    <TextInput
                      className="border border-border rounded-lg px-2 py-1.5 text-sm text-text"
                      value={v.plannedDepartLocal}
                      onChangeText={(t) =>
                        setVehicles((prev) => prev.map((x, i) => (i === idx ? { ...x, plannedDepartLocal: t } : x)))
                      }
                    />
                  )}
                </View>
              ))}
              <Button label="Add vehicle" variant="secondary" size="sm" onPress={addVehicle} />

              <View className="flex-row items-center justify-between mt-4 mb-2">
                <Text className="text-sm font-semibold text-text">Lines to ship</Text>
                {preset?.salesOrderId ? (
                  <Button label="Select all on order" variant="ghost" size="sm" onPress={selectAllOnOrder} />
                ) : null}
              </View>
              {linesBlock}
            </ScrollView>
            <View className="px-4 pb-4">{footer}</View>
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