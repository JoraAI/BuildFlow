/**
 * Capture one operation-level reason for all lines moved to Partial Dispatched.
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
  const [reasonCategory, setReasonCategory] = useState<MailroomPartialReasonCategory>('STOCK_UNAVAILABLE');
  const [explanation, setExplanation] = useState('');
  const [expectedResolutionAt, setExpectedResolutionAt] = useState('');

  useEffect(() => {
    if (!visible) return;
    setReasonCategory('STOCK_UNAVAILABLE');
    setExplanation('');
    setExpectedResolutionAt('');
  }, [visible, lines]);

  const submit = () => {
    if (!explanation.trim()) return;
    onSubmit(lines.map((line) => ({
      salesOrderLineId: line.salesOrderLineId,
      itemName: line.itemName,
      remainingQty: line.remainingQty,
      unit: line.unit,
      reasonCategory,
      explanation: explanation.trim(),
      expectedResolutionAt: expectedResolutionAt.trim(),
    })));
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 bg-black/40 justify-center px-4 py-8">
        <View className="bg-card rounded-2xl border border-border max-h-[90%] overflow-hidden max-w-lg w-full self-center">
          <View className="px-4 py-3 border-b border-border">
            <Text className="text-base font-bold text-text">Partial dispatch reason</Text>
            <Text className="text-xs text-muted mt-1">
              One reason and note will be recorded for this move and applied to every outstanding line.
            </Text>
          </View>
          <ScrollView className="max-h-[60vh] px-4 py-3">
            <Text className="text-xs font-semibold text-muted mb-2">AFFECTED OUTSTANDING LINES</Text>
            {lines.map((line) => (
              <View key={line.salesOrderLineId} className="py-2 border-b border-border/50">
                <Text className="text-sm font-semibold text-text">{line.itemName}</Text>
                <Text className="text-[11px] text-muted">{line.remainingQty} {line.unit} outstanding</Text>
              </View>
            ))}
            <Text className="text-[10px] font-semibold text-muted uppercase mt-4 mb-2">Reason category</Text>
            <View className="flex-row flex-wrap gap-2 mb-3">
              {CATEGORIES.map(([key, label]) => {
                const selected = reasonCategory === key;
                return (
                  <Pressable
                    key={key}
                    onPress={() => setReasonCategory(key)}
                    className={`px-3 py-2 rounded-lg border ${selected ? 'border-primary bg-primary/10' : 'border-border'}`}
                  >
                    <Text className={`text-xs ${selected ? 'text-primary font-semibold' : 'text-muted'}`}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <TextInput
              className="border border-border rounded-lg px-3 py-2 text-sm text-text min-h-[84px]"
              multiline
              placeholder="Dispatch-level explanation (required)"
              value={explanation}
              onChangeText={setExplanation}
            />
            <TextInput
              className="border border-border rounded-lg px-3 py-2 text-sm text-text mt-2"
              placeholder="Expected resolution (YYYY-MM-DD, optional)"
              value={expectedResolutionAt}
              onChangeText={setExpectedResolutionAt}
            />
          </ScrollView>
          <View className="flex-row gap-2 px-4 py-3 border-t border-border">
            <Button variant="secondary" label="Cancel" onPress={onClose} disabled={busy} className="flex-1" />
            <Button label="Save & move" onPress={submit} loading={busy} disabled={!explanation.trim()} className="flex-1" />
          </View>
        </View>
      </View>
    </Modal>
  );
}
