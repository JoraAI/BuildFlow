/**
 * Open order lines awaiting dispatch (partial-friendly).
 */
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, TextInput } from 'react-native';
import { Button } from '@/components/ui';
import { useOpenShipments, type OpenShipmentLine } from '@/services/sales.queries';

export function ReadyToShipPanel({
  query,
  onOpenDispatch,
}: {
  query: string;
  onOpenDispatch: (opts?: { preselectLineIds: string[]; qtyByLineId?: Record<string, string> }) => void;
}) {
  const { data, isLoading } = useOpenShipments(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>({});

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
    const ids = [...selected];
    const qtyByLineId: Record<string, string> = {};
    for (const id of ids) {
      if (qtyByLine[id]?.trim()) qtyByLineId[id] = qtyByLine[id]!.trim();
    }
    onOpenDispatch({ preselectLineIds: ids, qtyByLineId });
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
          label={selected.size > 0 ? `Dispatch (${selected.size})` : 'Dispatch…'}
          size="sm"
          variant="accent"
          onPress={openFullDispatch}
        />
      </View>
      {rows.slice(0, 12).map((l: OpenShipmentLine) => {
        const on = selected.has(l.salesOrderLineId);
        return (
          <Pressable
            key={l.salesOrderLineId}
            onPress={() => toggle(l.salesOrderLineId)}
            className={`mb-2 p-3 rounded-xl border ${on ? 'border-primary bg-primary/5' : 'border-border'}`}
          >
            <Text className="text-xs font-semibold text-text">
              {l.customerName} · {l.soNumber}
            </Text>
            <Text className="text-[11px] text-muted mt-0.5">
              {l.itemName} · rem {l.remainingQty} {l.unit}
            </Text>
            {on ? (
              <View className="mt-2 flex-row items-center gap-2">
                <Text className="text-[11px] text-muted">Qty</Text>
                <TextInput
                  className="w-20 border border-border rounded-lg px-2 py-1 text-xs text-text"
                  keyboardType="decimal-pad"
                  placeholder={String(l.remainingQty)}
                  value={qtyByLine[l.salesOrderLineId] ?? ''}
                  onChangeText={(t) => setQtyByLine((p) => ({ ...p, [l.salesOrderLineId]: t }))}
                />
              </View>
            ) : null}
          </Pressable>
        );
      })}
      {rows.length > 12 ? (
        <Text className="text-[11px] text-muted">+ {rows.length - 12} more — use Dispatch to see all lines</Text>
      ) : null}
    </View>
  );
}