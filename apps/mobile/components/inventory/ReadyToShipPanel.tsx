/**
 * Open order lines awaiting dispatch — select rows then open full dispatch sheet for qty.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, toast } from '@/components/ui';
import { useOpenShipments, type OpenShipmentLine } from '@/services/sales.queries';

export function ReadyToShipPanel({
  query,
  onOpenDispatch,
  actionLabel = 'Add to ride…',
}: {
  query: string;
  onOpenDispatch: (opts?: { preselectLineIds: string[]; salesOrderId?: string; draftRunId?: string }) => void;
  actionLabel?: string;
}) {
  const { data, isLoading } = useOpenShipments(true, { refetchOnWindowFocus: true });
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const q = query.trim().toLowerCase();
  const rows = useMemo(() => {
    const list = data ?? [];
    if (!q) return list;
    return list.filter(
      (l: OpenShipmentLine) =>
        l.soNumber.toLowerCase().includes(q) ||
        l.customerName.toLowerCase().includes(q) ||
        l.itemName.toLowerCase().includes(q),
    );
  }, [data, q]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openFullDispatch = () => {
    if (selected.size === 0) {
      onOpenDispatch();
      return;
    }
    const selectedLines = rows.filter((r: OpenShipmentLine) => selected.has(r.salesOrderLineId));
    const soIds = new Set(selectedLines.map((r: OpenShipmentLine) => r.salesOrderId));
    if (soIds.size > 1) {
      toast.error('Select lines from one sales order at a time');
      return;
    }
    const salesOrderId = selectedLines[0]?.salesOrderId;
    onOpenDispatch({ preselectLineIds: [...selected], salesOrderId });
  };

  if (isLoading) {
    return <Text className="text-xs text-muted px-4 pb-2">Loading lines ready to ship…</Text>;
  }
  if (rows.length === 0) {
    return (
      <View className="px-4 pb-3">
        <Text className="text-sm font-semibold text-text">Ready to ship</Text>
        <Text className="text-xs text-muted mt-1">No open quantities on confirmed orders.</Text>
      </View>
    );
  }

  return (
    <View className="px-4 pb-3">
      <View className="flex-row items-center justify-between gap-2 mb-2">
        <Text className="text-sm font-semibold text-text">Ready to ship</Text>
        <Button
          label={selected.size > 0 ? `${actionLabel.replace('…', '')} (${selected.size})` : actionLabel}
          size="sm"
          variant="accent"
          onPress={openFullDispatch}
        />
      </View>
      {rows.map((l: OpenShipmentLine) => {
        const on = selected.has(l.salesOrderLineId);
        return (
          <View
            key={l.salesOrderLineId}
            className={`mb-2 p-3 rounded-xl border flex-row items-start gap-2 ${
              on ? 'border-primary bg-primary/5' : 'border-border'
            }`}
          >
            <Pressable
              onPress={() => toggle(l.salesOrderLineId)}
              hitSlop={8}
              className={`w-6 h-6 rounded-md border items-center justify-center mt-0.5 ${
                on ? 'border-primary bg-primary' : 'border-border bg-card'
              }`}
            >
              {on ? <Ionicons name="checkmark" size={16} color="#fff" /> : null}
            </Pressable>
            <View className="flex-1 min-w-0">
              <Text className="text-xs font-semibold text-text">
                {l.customerName} · {l.soNumber}
              </Text>
              <Text className="text-[11px] text-muted mt-0.5">
                {l.itemName} · rem {l.remainingQty} {l.unit}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}