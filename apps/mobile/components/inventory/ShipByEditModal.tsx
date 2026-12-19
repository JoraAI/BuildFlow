import React, { useEffect, useState } from 'react';
import { View, Text, Modal, Pressable, TextInput } from 'react-native';
import { Button, BusyOverlay, useBusy, toast } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { usePatchPoShipBy } from '@/services/inbound-orders.queries';

export function ShipByEditModal({
  visible,
  onClose,
  title,
  shipBy,
  salesOrderId,
  salesOrderLineId,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  shipBy: string;
  salesOrderId?: string;
  salesOrderLineId?: string;
}) {
  const { isPhone } = useViewport();
  const patch = usePatchPoShipBy();
  const { busy, run } = useBusy();
  const [value, setValue] = useState(shipBy);

  useEffect(() => {
    if (visible) setValue(shipBy);
  }, [visible, shipBy]);

  const save = () =>
    void run(async () => {
      const ship = value.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ship)) {
        toast.error('Use YYYY-MM-DD');
        return;
      }
      await patch.mutateAsync({
        shipBy: ship,
        salesOrderId,
        salesOrderLineId,
      });
      toast.success('Ship-by updated');
      onClose();
    });

  return (
    <Modal visible={visible} transparent animationType={isPhone ? 'slide' : 'fade'} onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 items-center justify-center p-4" onPress={onClose}>
        <Pressable
          className="bg-card rounded-2xl w-full max-w-md p-4"
          onPress={(e) => e.stopPropagation()}
        >
          <BusyOverlay visible={busy} />
          <Text className="text-lg font-bold text-text mb-2">{title}</Text>
          <Text className="text-xs text-muted mb-2">Ship-by date (calendar day)</Text>
          <TextInput
            className="border border-border rounded-lg px-3 py-2 text-text mb-4"
            value={value}
            onChangeText={setValue}
            placeholder="YYYY-MM-DD"
            autoCapitalize="none"
          />
          <View className="flex-row gap-2 justify-end">
            <Button label="Cancel" variant="secondary" onPress={onClose} />
            <Button label="Save" variant="accent" onPress={save} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}