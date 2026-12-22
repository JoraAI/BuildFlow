/**
 * Capture one operation-level reason for all lines moved to Partial Dispatched.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, Modal, ScrollView, TextInput, Pressable, KeyboardAvoidingView, Platform, useWindowDimensions } from 'react-native';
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
  const { height: viewportHeight, width: viewportWidth } = useWindowDimensions();
  const isOtherReason = reasonCategory === 'OTHER';

  useEffect(() => {
    if (!visible) return;
    setReasonCategory('STOCK_UNAVAILABLE');
    setExplanation('');
    setExpectedResolutionAt('');
  }, [visible, lines]);

  const submit = () => {
    if (isOtherReason && !explanation.trim()) return;
    onSubmit(lines.map((line) => ({
      salesOrderLineId: line.salesOrderLineId,
      itemName: line.itemName,
      remainingQty: line.remainingQty,
      unit: line.unit,
      reasonCategory,
      explanation: isOtherReason ? explanation.trim() : MAILROOM_PARTIAL_REASON_LABELS[reasonCategory],
      expectedResolutionAt: isOtherReason ? expectedResolutionAt.trim() : '',
    })));
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView
        className="flex-1 bg-black/45 justify-center items-center px-3"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          className="bg-card rounded-2xl border border-border overflow-hidden self-center w-full"
          style={{
            maxWidth: 560,
            width: Math.min(viewportWidth - 24, 560),
            maxHeight: viewportHeight * 0.9,
          }}
        >
          <View className="px-4 py-3 border-b border-border">
            <Text className="text-base font-bold text-text">Partial dispatch reason</Text>
            <Text className="text-xs text-muted mt-1">
              Select the reason for the outstanding quantities. This reason will be recorded against every affected line.
            </Text>
          </View>
          <ScrollView
            className="px-4 py-3"
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ paddingBottom: 8 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
          >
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
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    className={`px-3 py-2.5 rounded-xl border ${selected ? 'border-primary bg-primary/10' : 'border-border bg-background'}`}
                  >
                    <Text className={`text-xs ${selected ? 'text-primary font-semibold' : 'text-text'}`}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {isOtherReason ? (
              <View className="mt-1">
                <Text className="text-[10px] font-semibold text-muted uppercase mb-2">Additional notes</Text>
                <TextInput
                  className="border border-border rounded-xl px-3 py-3 text-sm text-text min-h-[100px]"
                  multiline
                  textAlignVertical="top"
                  placeholder="Explain the reason for the partial dispatch (required)"
                  value={explanation}
                  onChangeText={setExplanation}
                  accessibilityLabel="Additional notes"
                />
                <TextInput
                  className="border border-border rounded-xl px-3 py-3 text-sm text-text mt-2"
                  placeholder="Expected resolution (YYYY-MM-DD, optional)"
                  value={expectedResolutionAt}
                  onChangeText={setExpectedResolutionAt}
                  accessibilityLabel="Expected resolution date"
                />
              </View>
            ) : null}
          </ScrollView>
          <View className="flex-row gap-2 px-4 py-3 border-t border-border bg-card">
            <Button variant="secondary" label="Cancel" onPress={onClose} disabled={busy} className="flex-1" />
            <Button label="Save & move" onPress={submit} loading={busy} disabled={isOtherReason && !explanation.trim()} className="flex-1" />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}