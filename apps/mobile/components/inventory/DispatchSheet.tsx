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
import { Button, BusyOverlay, useBusy, toast } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { useWarehouses, type Warehouse } from '@/services/warehouse.queries';
import {
  useOpenShipments,
  useCreateDeliveryRun,
  useDeliveryRunAction,
  type OpenShipmentLine,
} from '@/services/sales.queries';

type VehicleDraft = { code: string; label: string; driverName: string };
type PickRow = OpenShipmentLine & { shipQty: string; selected: boolean; vehicleCode: string };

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
};

const DispatchLineRow = memo(function DispatchLineRow({
  row: r,
  tableMode,
  vehicles,
  onToggle,
  onQty,
  onVehicle,
  onFillMax,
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
    };
  });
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
  const { isPhone, isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const { busy, run } = useBusy();
  const openShipments = useOpenShipments(open, { refetchOnWindowFocus: false });
  const createRun = useCreateDeliveryRun();
  const runAction = useDeliveryRunAction();
  const { data: warehouses } = useWarehouses();

  const [vehicles, setVehicles] = useState<VehicleDraft[]>([
    { code: 'V1', label: 'Truck 1', driverName: '' },
  ]);
  const [rows, setRows] = useState<PickRow[]>([]);
  const [locationId, setLocationId] = useState<string | undefined>();
  const [notes, setNotes] = useState('');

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
    setVehicles([{ code: 'V1', label: 'Truck 1', driverName: '' }]);
    setNotes('');
    const defaultWh = warehouses?.find((w: Warehouse) => w.isDefault)?.id ?? warehouses?.[0]?.id;
    setLocationId(defaultWh);
  }, [open, sessionId, openShipments.data, warehouses, preset]);

  const selected = useMemo(() => rows.filter((r) => r.selected && Number(r.shipQty) > 0), [rows]);
  const tripSummary = useMemo(() => estimateTripSummary(rows), [rows]);

  const addVehicle = () => {
    const n = vehicles.length + 1;
    const code = `V${n}`;
    setVehicles((prev) => [...prev, { code, label: `Truck ${n}`, driverName: '' }]);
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

  const submit = async () => {
    if (selected.length === 0) {
      toast.error('Select at least one line to ship');
      return;
    }
    for (const r of selected) {
      const qty = Number(r.shipQty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > r.remainingQty + 0.0001) {
        toast.error(`Invalid qty for ${r.itemName}`);
        return;
      }
    }
    await run(async () => {
      const created = await createRun.mutateAsync({
        notes: notes.trim() || undefined,
        vehicles: vehicles.map((v) => ({
          code: v.code,
          label: v.label.trim() || v.code,
          driverName: v.driverName.trim() || null,
        })),
        lines: selected.map((r) => ({
          salesOrderLineId: r.salesOrderLineId,
          quantity: Number(r.shipQty),
          vehicleCode: r.vehicleCode,
        })),
      });
      const dispatched = await runAction.mutateAsync({ id: created.id, action: 'dispatch', locationId });
      const challanCount = dispatched.challans?.length ?? tripSummary.challanCount;
      toast.success(
        `Trip ${dispatched.runNumber} dispatched · ${challanCount} challan${challanCount === 1 ? '' : 's'}`,
      );
      onClose();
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
      />
    ),
    [tableMode, vehicles, toggleLine, setLineQty, setLineVehicle, fillMax],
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
                Assign lines to vehicles, then dispatch. Stock moves OUT and challans are created per customer ×
                vehicle.
              </Text>
            </View>

            <ScrollView
              className="px-4 flex-shrink"
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              contentContainerStyle={{ paddingBottom: 8 }}
            >
              <Text className="text-sm font-semibold text-text mb-2">Vehicles</Text>
              {vehicles.map((v, idx) => (
                <View key={v.code} className="mb-2 flex-row gap-2 items-center">
                  <Text className="text-xs text-muted w-8">{v.code}</Text>
                  <TextInput
                    className="flex-1 border border-border rounded-lg px-2 py-1.5 text-sm text-text"
                    value={v.label}
                    onChangeText={(t) =>
                      setVehicles((prev) => prev.map((x, i) => (i === idx ? { ...x, label: t } : x)))
                    }
                    placeholder="Truck / plate"
                  />
                  <TextInput
                    className="w-28 border border-border rounded-lg px-2 py-1.5 text-sm text-text"
                    value={v.driverName}
                    onChangeText={(t) =>
                      setVehicles((prev) => prev.map((x, i) => (i === idx ? { ...x, driverName: t } : x)))
                    }
                    placeholder="Driver"
                  />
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
    </Modal>
  );
}