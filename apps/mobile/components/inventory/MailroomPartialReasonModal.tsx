/**
 * Capture mandatory partial-dispatch reasons when moving lines to Partial Dispatched.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, Modal, ScrollView, TextInput, Pressable } from 'react-native';
import { MAILROOM_PARTIAL_REASON_LABELS, type MailroomPartialReasonCategory } from '@buildflow/shared';
import { Button } from '@/components/ui';
import type { MailroomBoardLine } from '@/services/inbound-orders.queries';

export type PartialReasonRow = {
  salesOrderLineId: string;
  itemName: string;
  remainingQty: number;
  unit: string;
  reasonCategory: MailroomPartialReasonCategory;
  explanation: string;
  expectedResolutionAt: string;
};

type Props = {
  visible: boolean;
  lines: MailroomBoardLine[];
  busy?: boolean;
  onClose: () => void;
  onSubmit: (rows: PartialReasonRow[]) => void;
};

const CATEGORIES = Object.entries(MAILROOM_PARTIAL_REASON_LABELS) as Array<
  [MailroomPartialReasonCategory, string]
>;

export function MailroomPartialReasonModal({ visible, lines, busy, onClose, onSubmit }: Props) {
  const [rows, setRows] = useState<PartialReasonRow[]>([]);

  useEffect(() => {
    if (!visible) return;
    setRows(
      lines.map((l) => ({
        salesOrderLineId: l.salesOrderLineId,
        itemName: l.itemName,
        remainingQty: l.remainingQty,
        unit: l.unit,
        reasonCategory: 'STOCK_UNAVAILABLE',
        explanation: '',
        expectedResolutionAt: '',
      })),
    );
  }, [visible, lines]);

  const submit = () => {
    const invalid = rows.find((r) => !r.explanation.trim());
    if (invalid) return;
    onSubmit(rows);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 bg-black/40 justify-center px-4 py-8">
        <View className="bg-card rounded-2xl border border-border max-h-[90%] overflow-hidden max-w-lg w-full self-center">
          <View className="px-4 py-3 border-b border-border">
            <Text className="text-base font-bold text-text">Outstanding item reasons</Text>
            <Text className="text-xs text-muted mt-1">
              Every balance line needs a reason before Partially Dispatched.
            </Text>
          </View>
          <ScrollView className="max-h-[60vh] px-4 py-3">
            {rows.map((row, idx) => (
              <View key={row.salesOrderLineId} className="mb-4 pb-4 border-b border-border/60">
                <Text className="text-sm font-semibold text-text">{row.itemName}</Text>
                <Text className="text-[11px] text-muted mb-2">
                  {row.remainingQty} {row.unit} outstanding
                </Text>
                <Text className="text-[10px] font-semibold text-muted uppercase mb-1">Reason</Text>
                <View className="flex-row flex-wrap gap-1 mb-2">
                  {CATEGORIES.map(([key, label]) => {
                    const selected = row.reasonCategory === key;
                    return (
                      <Pressable
                        key={key}
                        onPress={() =>
                          setRows((prev) => {
                            const next = [...prev];
                            next[idx] = { ...next[idx]!, reasonCategory: key };
                            return next;
                          })
                        }
                        className={`px-2 py-1 rounded-lg border ${selected ? 'border-primary bg-primary/10' : 'border-border'}`}
                      >
                        <Text className={`text-[10px] ${selected ? 'text-primary font-semibold' : 'text-muted'}`}>
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <TextInput
                  className="border border-border rounded-lg px-3 py-2 text-sm text-text min-h-[72px]"
                  multiline
                  placeholder="Detailed explanation (required)"
                  value={row.explanation}
                  onChangeText={(t) =>
                    setRows((prev) => {
                      const next = [...prev];
                      next[idx] = { ...next[idx]!, explanation: t };
                      return next;
                    })
                  }
                />
                <TextInput
                  className="border border-border rounded-lg px-3 py-2 text-sm text-text mt-2"
                  placeholder="Expected resolution (YYYY-MM-DD, optional)"
                  value={row.expectedResolutionAt}
                  onChangeText={(t) =>
                    setRows((prev) => {
                      const next = [...prev];
                      next[idx] = { ...next[idx]!, expectedResolutionAt: t };
                      return next;
                    })
                  }
                />
              </View>
            ))}
          </ScrollView>
          <View className="flex-row gap-2 px-4 py-3 border-t border-border">
            <Button variant="secondary" label="Cancel" onPress={onClose} disabled={busy} className="flex-1" />
            <Button label="Save & move" onPress={submit} loading={busy} className="flex-1" />
          </View>
        </View>
      </View>
    </Modal>
  );
}