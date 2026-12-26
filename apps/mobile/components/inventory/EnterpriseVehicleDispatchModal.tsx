/**
 * Enterprise IM — assign vehicle and dispatch lines immediately (no ride board).
 */
import React, { useEffect, useState } from 'react';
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
import { useDirectVehicleDispatch } from '@/services/inbound-orders.queries';
import { useFleetVehicles, type FleetVehicle } from '@/services/fleet.queries';
import { useOpenShipments, type OpenShipmentLine } from '@/services/sales.queries';

export type EnterpriseDispatchPreset = {
  salesOrderId: string;
  preselectLineIds?: string[];
};

type RowState = OpenShipmentLine & { shipQty: string; selected: boolean };

export function EnterpriseVehicleDispatchModal({
  open,
  preset,
  onClose,
}: {
  open: boolean;
  preset: EnterpriseDispatchPreset | null;
  onClose: () => void;
}) {
  const { isPhone } = useViewport();
  const shipments = useOpenShipments(open);
  const dispatch = useDirectVehicleDispatch();
  const fleetQ = useFleetVehicles(true, { enabled: open });
  const { busy, run } = useBusy();

  const [rows, setRows] = useState<RowState[]>([]);
  const [fleetVehicleId, setFleetVehicleId] = useState<string | null>(null);
  const [driverName, setDriverName] = useState('');

  useEffect(() => {
    if (!open || !preset) return;
    const pre = new Set(preset.preselectLineIds ?? []);
    const forOrder = (shipments.data ?? []).filter((l: OpenShipmentLine) => l.salesOrderId === preset.salesOrderId);
    setRows(
      forOrder.map((l: OpenShipmentLine) => ({
        ...l,
        shipQty: String(l.remainingQty),
        selected: pre.size === 0 || pre.has(l.salesOrderLineId),
      })),
    );
    setFleetVehicleId(null);
    setDriverName('');
  }, [open, preset, shipments.data]);

  const applyFleet = (f: FleetVehicle) => {
    setFleetVehicleId(f.id);
    setDriverName(f.defaultDriverName ?? '');
  };

  const submit = () =>
    void run(async () => {
      if (!preset) return;
      if (!fleetVehicleId) {
        toast.error('Select a vehicle');
        return;
      }
      const selected = rows.filter((r) => r.selected);
      if (selected.length === 0) {
        toast.error('Select at least one line');
        return;
      }
      for (const r of selected) {
        const q = Number(r.shipQty);
        if (!Number.isFinite(q) || q <= 0 || q > r.remainingQty + 0.0001) {
          toast.error(`Invalid qty for ${r.itemName}`);
          return;
        }
      }
      await dispatch.mutateAsync({
        salesOrderId: preset.salesOrderId,
        fleetVehicleId,
        driverName: driverName.trim() || null,
        matches: selected.map((r) => ({
          salesOrderLineId: r.salesOrderLineId,
          quantity: Number(r.shipQty),
          selected: true,
        })),
      });
      toast.success('Dispatched — stock moved OUT');
      onClose();
    });

  const soLabel = rows[0]?.soNumber ?? 'Sales order';

  return (
    <Modal visible={open} transparent animationType={Platform.OS === 'ios' ? 'slide' : 'fade'} onRequestClose={onClose}>
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable className="flex-1 bg-black/40 justify-end" onPress={onClose}>
          <Pressable
            className={`bg-card rounded-t-2xl max-h-[90%] ${isPhone ? '' : 'mx-auto w-full max-w-lg'}`}
            onPress={(e) => e.stopPropagation()}
          >
            <BusyOverlay visible={busy} />
            <View className="px-4 pt-4 pb-2 border-b border-border flex-row justify-between items-center">
              <Text className="text-base font-bold text-text">Dispatch · {soLabel}</Text>
              <Pressable onPress={onClose}>
                <Ionicons name="close" size={24} color="#64748b" />
              </Pressable>
            </View>
            <ScrollView className="px-4 py-3" keyboardShouldPersistTaps="handled">
              <Text className="text-xs font-semibold text-muted uppercase mb-2">Vehicle</Text>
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
                      <Text className="text-xs font-semibold">{f.displayName?.trim() || f.registrationNumber}</Text>
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
              <TextInput
                className="border border-border rounded-xl px-3 py-2 text-sm mb-3"
                placeholder="Driver name"
                value={driverName}
                onChangeText={setDriverName}
              />
              {rows.map((r) => (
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
                  <Text className="text-sm font-medium text-text">{r.itemName}</Text>
                  <Text className="text-xs text-muted">{r.remainingQty} {r.unit} remaining</Text>
                  <TextInput
                    className="border border-border rounded-lg px-2 py-1 mt-2 text-sm"
                    value={r.shipQty}
                    keyboardType="decimal-pad"
                    editable={r.selected}
                    onChangeText={(v) =>
                      setRows((prev) =>
                        prev.map((x) =>
                          x.salesOrderLineId === r.salesOrderLineId ? { ...x, shipQty: v } : x,
                        ),
                      )
                    }
                  />
                </Pressable>
              ))}
            </ScrollView>
            <View className="px-4 pb-4">
              <Button label="Dispatch now" variant="accent" onPress={submit} />
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}