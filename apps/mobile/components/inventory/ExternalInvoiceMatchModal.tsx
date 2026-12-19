import React, { useEffect, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView, TextInput } from 'react-native';
import { Button, BusyOverlay, useBusy, toast, Card } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import {
  useApplyExternalInvoice,
  type ExternalInvoiceMatchRow,
} from '@/services/inbound-orders.queries';

type RowState = ExternalInvoiceMatchRow & { quantity: string; selected: boolean };

export function ExternalInvoiceMatchModal({
  visible,
  onClose,
  documentId,
  matches,
  draftRunId,
}: {
  visible: boolean;
  onClose: () => void;
  documentId: string;
  matches: ExternalInvoiceMatchRow[];
  draftRunId?: string;
}) {
  const { isPhone } = useViewport();
  const apply = useApplyExternalInvoice();
  const { busy, run } = useBusy();
  const [rows, setRows] = useState<RowState[]>([]);
  const [rideName, setRideName] = useState('');

  useEffect(() => {
    if (!visible) return;
    setRows(
      matches.map((m) => ({
        ...m,
        quantity: String(m.suggestedQty),
        selected: m.confidence >= 0.5,
      })),
    );
    setRideName('');
  }, [visible, matches]);

  const toggle = (id: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.salesOrderLineId === id ? { ...r, selected: !r.selected } : r,
      ),
    );
  };

  const setQty = (id: string, quantity: string) => {
    setRows((prev) =>
      prev.map((r) => (r.salesOrderLineId === id ? { ...r, quantity } : r)),
    );
  };

  const applyToStaging = () =>
    void run(async () => {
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
      await apply.mutateAsync({
        documentId,
        draftRunId,
        rideName: rideName.trim() || undefined,
        matches: selected.map((r) => ({
          salesOrderLineId: r.salesOrderLineId,
          quantity: Number(r.quantity),
          selected: true,
        })),
      });
      toast.success('Staged on draft ride — start ride on trip board to dispatch stock');
      onClose();
    });

  return (
    <Modal visible={visible} transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 items-center justify-center p-2" onPress={onClose}>
        <Pressable
          className={`bg-card rounded-2xl w-full ${isPhone ? 'max-h-[92%]' : 'max-w-3xl max-h-[90vh]'} flex flex-col`}
          onPress={(e) => e.stopPropagation()}
        >
          <BusyOverlay visible={busy} />
          <View className="p-4 border-b border-border">
            <Text className="text-lg font-bold text-text">Match external invoice</Text>
            <Text className="text-xs text-muted mt-1">
              Confirm lines to stage on a draft ride (planning only — stock moves when you start the ride).
            </Text>
            <TextInput
              className="border border-border rounded-lg px-3 py-2 text-text mt-3"
              value={rideName}
              onChangeText={setRideName}
              placeholder="Draft ride name (optional)"
            />
          </View>
          <ScrollView className="flex-1 px-4 py-2">
            {rows.map((r) => {
              const low = r.confidence < 0.6;
              return (
                <Card key={r.salesOrderLineId} className="p-3 mb-2">
                  <Pressable onPress={() => toggle(r.salesOrderLineId)} className="flex-row gap-2">
                    <View
                      className={`w-5 h-5 rounded border mt-0.5 ${
                        r.selected ? 'bg-primary border-primary' : 'border-border'
                      }`}
                    />
                    <View className="flex-1 min-w-0">
                      <Text className="text-sm font-semibold text-text">{r.invoiceDescription}</Text>
                      <Text className="text-xs text-muted mt-0.5">
                        → {r.itemName}
                        {low ? ' · check match' : ''}
                      </Text>
                    </View>
                  </Pressable>
                  {r.selected ? (
                    <View className="flex-row items-center gap-2 mt-2 pl-7">
                      <Text className="text-xs text-muted">Qty</Text>
                      <TextInput
                        className="border border-border rounded-lg px-2 py-1 text-sm text-text w-24"
                        keyboardType="decimal-pad"
                        value={r.quantity}
                        onChangeText={(v) => setQty(r.salesOrderLineId, v)}
                      />
                      <Text className="text-xs text-muted">max {r.maxQty}</Text>
                    </View>
                  ) : null}
                </Card>
              );
            })}
          </ScrollView>
          <View className="p-4 flex-row gap-2 justify-end border-t border-border">
            <Button label="Cancel" variant="secondary" onPress={onClose} />
            <Button label="Apply to dispatch column" variant="accent" onPress={applyToStaging} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}