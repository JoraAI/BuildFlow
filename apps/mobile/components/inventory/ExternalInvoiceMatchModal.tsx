import React, { useEffect, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView, TextInput } from 'react-native';
import { Button, BusyOverlay, useBusy, toast, Card } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useConfirmMailroomDispatch,
  type ExternalInvoiceMatchRow,
} from '@/services/inbound-orders.queries';
import { useFleetVehicles, type FleetVehicle } from '@/services/fleet.queries';

type RowState = ExternalInvoiceMatchRow & { quantity: string; selected: boolean };

export function ExternalInvoiceMatchModal({
  visible,
  onClose,
  documentId,
  matches,
}: {
  visible: boolean;
  onClose: () => void;
  documentId: string;
  matches: ExternalInvoiceMatchRow[];
}) {
  const { isPhone } = useViewport();
  const confirm = useConfirmMailroomDispatch();
  const fleetQ = useFleetVehicles(true, { enabled: visible });
  const { busy, run } = useBusy();
  const [rows, setRows] = useState<RowState[]>([]);
  const [fleetVehicleId, setFleetVehicleId] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setRows(
      matches.map((m) => ({
        ...m,
        quantity: String(m.suggestedQty),
        selected: m.confidence >= 0.5,
      })),
    );
    setFleetVehicleId(null);
  }, [visible, matches]);

  const applyFleet = (f: FleetVehicle) => setFleetVehicleId(f.id);

  const applyToStaging = () =>
    void run(async () => {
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
        const q = Number(r.quantity);
        if (!Number.isFinite(q) || q <= 0 || q > r.maxQty + 0.0001) {
          toast.error(`Invalid qty for ${r.itemName}`);
          return;
        }
      }
      await confirm.mutateAsync({
        documentId,
        fleetVehicleId,
        matches: selected.map((r) => ({
          salesOrderLineId: r.salesOrderLineId,
          quantity: Number(r.quantity),
          selected: true,
        })),
      });
      toast.success('Dispatched');
      onClose();
    });

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 justify-center p-4" onPress={onClose}>
        <Pressable
          className={`bg-card rounded-2xl max-h-[85%] ${isPhone ? '' : 'max-w-md mx-auto w-full'}`}
          onPress={(e) => e.stopPropagation()}
        >
          <BusyOverlay visible={busy} />
          <ScrollView className="p-4">
            <Text className="text-base font-bold text-text mb-2">Verify dispatch proof</Text>
            <ScrollView horizontal className="mb-3">
              {(fleetQ.data ?? []).map((f: FleetVehicle) => (
                <Pressable
                  key={f.id}
                  onPress={() => applyFleet(f)}
                  className={`mr-2 px-3 py-2 rounded-lg border ${
                    fleetVehicleId === f.id ? 'border-primary' : 'border-border'
                  }`}
                >
                  <Text className="text-xs">{f.registrationNumber}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {rows.map((r) => (
              <Card key={r.salesOrderLineId} className="p-3 mb-2">
                <Text className="text-sm font-medium">{r.itemName}</Text>
                <TextInput
                  className="border border-border rounded px-2 py-1 mt-1"
                  value={r.quantity}
                  onChangeText={(q) =>
                    setRows((prev) =>
                      prev.map((x) => (x.salesOrderLineId === r.salesOrderLineId ? { ...x, quantity: q } : x)),
                    )
                  }
                />
              </Card>
            ))}
            <Button label="Approve dispatch" variant="accent" onPress={applyToStaging} />
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}