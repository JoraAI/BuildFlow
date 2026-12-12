/**
 * Create a stock master item while confirming an inbound PO line.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, Modal, Pressable, TextInput } from 'react-native';
import type { InboundOrderLine } from '@/services/inbound-orders.queries';
import { useCreateResource } from '@/services/estimate.queries';
import { Button, BusyOverlay } from '@/components/ui';

export function InboundPoAddMasterModal({
  visible,
  line,
  onCreated,
  onSkipDrop,
  onCancel,
}: {
  visible: boolean;
  line: InboundOrderLine | null;
  onCreated: (resourceId: string, resourceName: string) => void;
  onSkipDrop: () => void;
  onCancel: () => void;
}) {
  const create = useCreateResource();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('nos');
  const [rate, setRate] = useState('');
  const [sku, setSku] = useState('');

  useEffect(() => {
    if (!line) return;
    setName(line.description.slice(0, 200));
    setUnit(line.unit?.trim() || 'nos');
    setRate(line.rate != null && line.rate > 0 ? String(line.rate) : '');
    setSku(line.sku?.trim() ?? '');
  }, [line?.description, line?.unit, line?.rate, line?.sku, line]);

  if (!visible || !line) return null;

  const submit = async () => {
    const parsedRate = parseFloat(rate) || line.rate || 0;
    const created = await create.mutateAsync({
      name: name.trim() || line.description.slice(0, 200),
      type: 'MATERIAL',
      unit: unit.trim() || 'nos',
      rate: parsedRate,
      sku: sku.trim() || undefined,
      gstRate: line.gstRate ?? undefined,
    });
    onCreated(created.id, created.name);
  };

  return (
    <Modal visible transparent animationType="fade">
      <Pressable className="flex-1 bg-black/50 items-center justify-center p-4" onPress={onCancel}>
        <Pressable
          className="bg-card rounded-2xl w-full max-w-md p-4"
          onPress={(e) => e.stopPropagation()}
        >
          <BusyOverlay visible={create.isPending} />
          <Text className="text-lg font-bold text-text mb-1">Add to stock master</Text>
          <Text className="text-xs text-muted mb-3" numberOfLines={3}>
            No catalog item mapped for: {line.description}
          </Text>
          <Text className="text-xs font-semibold text-muted mb-1">Name</Text>
          <TextInput
            className="border border-border rounded-lg px-3 py-2 text-text mb-2"
            value={name}
            onChangeText={setName}
          />
          <View className="flex-row gap-2 mb-2">
            <View className="flex-1">
              <Text className="text-xs font-semibold text-muted mb-1">Unit</Text>
              <TextInput
                className="border border-border rounded-lg px-3 py-2 text-text"
                value={unit}
                onChangeText={setUnit}
              />
            </View>
            <View className="flex-1">
              <Text className="text-xs font-semibold text-muted mb-1">Rate (₹)</Text>
              <TextInput
                className="border border-border rounded-lg px-3 py-2 text-text"
                value={rate}
                onChangeText={setRate}
                keyboardType="decimal-pad"
              />
            </View>
          </View>
          <Text className="text-xs font-semibold text-muted mb-1">SKU (optional)</Text>
          <TextInput
            className="border border-border rounded-lg px-3 py-2 text-text mb-4"
            value={sku}
            onChangeText={setSku}
          />
          <View className="gap-2">
            <Button label="Create and map line" variant="accent" onPress={() => void submit()} />
            <Button label="Drop this line instead" variant="secondary" onPress={onSkipDrop} />
            <Button label="Cancel confirm" variant="secondary" onPress={onCancel} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}