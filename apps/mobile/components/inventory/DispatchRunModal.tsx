/**
 * Multi-customer / multi-vehicle dispatch run builder.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView, TextInput } from 'react-native';
import { Button, BusyOverlay, useBusy, toast } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { useWarehouses, type Warehouse } from '@/services/warehouse.queries';
import {
  useOpenShipments,
  useCreateDeliveryRun,
  useDeliveryRunAction,
  type OpenShipmentLine,
} from '@/services/sales.queries';

type PickRow = OpenShipmentLine & { shipQty: string; selected: boolean; vehicleCode: string };

export function DispatchRunModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { isPhone } = useViewport();
  const { busy, run } = useBusy();
  const openShipments = useOpenShipments(open);
  const createRun = useCreateDeliveryRun();
  const runAction = useDeliveryRunAction();
  const { data: warehouses } = useWarehouses();

  const [vehicles, setVehicles] = useState([
    { code: 'V1', label: 'Truck 1', driverName: '' },
  ]);
  const [rows, setRows] = useState<PickRow[]>([]);
  const [locationId, setLocationId] = useState<string | undefined>();
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    const list: OpenShipmentLine[] = openShipments.data ?? [];
    setRows(
      list.map((l: OpenShipmentLine) => ({
        ...l,
        shipQty: String(l.remainingQty),
        selected: false,
        vehicleCode: 'V1',
      })),
    );
    setVehicles([{ code: 'V1', label: 'Truck 1', driverName: '' }]);
    setNotes('');
    setLocationId(warehouses?.[0]?.id);
  }, [open, openShipments.data, warehouses]);

  const selected = useMemo(() => rows.filter((r) => r.selected && Number(r.shipQty) > 0), [rows]);

  const addVehicle = () => {
    const n = vehicles.length + 1;
    setVehicles((prev) => [...prev, { code: `V${n}`, label: `Truck ${n}`, driverName: '' }]);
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
      await runAction.mutateAsync({ id: created.id, action: 'dispatch', locationId });
      toast.success(`Dispatched ${created.runNumber}`);
      onClose();
    });
  };

  return (
    <Modal visible={open} transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={busy ? undefined : onClose}>
      <Pressable
        className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
        onPress={busy ? undefined : onClose}
      >
        <Pressable
          className={`bg-card ${isPhone ? 'rounded-t-2xl max-h-[94%]' : 'rounded-2xl w-full max-w-3xl max-h-[90%]'}`}
          onPress={(e) => e.stopPropagation()}
        >
          <BusyOverlay visible={busy} />
          <View className="px-4 pt-4 pb-2">
            <Text className="text-lg font-bold text-text">Dispatch run</Text>
            <Text className="text-xs text-muted mt-1">
              Ship partial quantities across multiple customer orders, split by vehicle
            </Text>
          </View>
          <ScrollView className="px-4" contentContainerStyle={{ paddingBottom: 28 }}>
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

            <Text className="text-sm font-semibold text-text mt-4 mb-2">Open order lines</Text>
            {openShipments.isLoading ? (
              <Text className="text-xs text-muted">Loading…</Text>
            ) : rows.length === 0 ? (
              <Text className="text-xs text-muted">No confirmed order lines with remaining qty.</Text>
            ) : (
              rows.map((r) => (
                <Pressable
                  key={r.salesOrderLineId}
                  onPress={() =>
                    setRows((prev) =>
                      prev.map((x) =>
                        x.salesOrderLineId === r.salesOrderLineId ? { ...x, selected: !x.selected } : x,
                      ),
                    )
                  }
                  className={`mb-2 p-3 rounded-xl border ${r.selected ? 'border-primary bg-primary/5' : 'border-border'}`}
                >
                  <Text className="text-sm font-semibold text-text">
                    {r.customerName} · {r.soNumber}
                  </Text>
                  <Text className="text-xs text-muted mt-0.5">
                    {r.itemName} · rem {r.remainingQty} {r.unit}
                  </Text>
                  {r.selected ? (
                    <View className="mt-2 flex-row gap-2 items-center">
                      <TextInput
                        className="w-24 border border-border rounded-lg px-2 py-1 text-sm text-text"
                        keyboardType="decimal-pad"
                        value={r.shipQty}
                        onChangeText={(t) =>
                          setRows((prev) =>
                            prev.map((x) =>
                              x.salesOrderLineId === r.salesOrderLineId ? { ...x, shipQty: t } : x,
                            ),
                          )
                        }
                      />
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        {vehicles.map((v) => (
                          <Pressable
                            key={v.code}
                            onPress={() =>
                              setRows((prev) =>
                                prev.map((x) =>
                                  x.salesOrderLineId === r.salesOrderLineId
                                    ? { ...x, vehicleCode: v.code }
                                    : x,
                                ),
                              )
                            }
                            className={`mr-2 px-2 py-1 rounded-md border ${
                              r.vehicleCode === v.code ? 'border-primary bg-primary/10' : 'border-border'
                            }`}
                          >
                            <Text className="text-xs text-text">{v.code}</Text>
                          </Pressable>
                        ))}
                      </ScrollView>
                    </View>
                  ) : null}
                </Pressable>
              ))
            )}

            {(warehouses?.length ?? 0) > 1 ? (
              <View className="mt-2 mb-2">
                <Text className="text-xs text-muted mb-1">Dispatch from warehouse</Text>
                <ScrollView horizontal>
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
              </View>
            ) : null}

            <TextInput
              className="border border-border rounded-lg px-3 py-2 text-sm text-text mt-2 mb-3"
              placeholder="Notes (optional)"
              value={notes}
              onChangeText={setNotes}
            />

            <Button
              label={`Create & dispatch (${selected.length} lines)`}
              variant="accent"
              onPress={() => void submit()}
            />
            <View className="h-2" />
            <Button label="Cancel" variant="secondary" onPress={onClose} />
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
