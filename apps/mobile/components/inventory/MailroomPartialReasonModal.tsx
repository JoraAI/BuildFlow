/**
 * Capture one operation-level reason for all lines moved to Partial Dispatched.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, Modal, ScrollView, TextInput, Pressable, KeyboardAvoidingView, Platform, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
      expectedResolutionAt: expectedResolutionAt.trim(),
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
            <View className="mt-4 mb-2">
              <Text className="text-xs font-bold text-text">Reason category</Text>
              <Text className="text-[11px] text-muted mt-1">Choose the main reason for the outstanding quantity.</Text>
            </View>
            <View className="flex-row flex-wrap justify-between gap-y-2 mb-4">
              {CATEGORIES.map(([key, label]) => {
                const selected = reasonCategory === key;
                const iconName =
                  key === 'STOCK_UNAVAILABLE' ? 'cube-outline' :
                  key === 'SUPPLIER_DELAY' ? 'time-outline' :
                  key === 'QUALITY_INSPECTION_PENDING' ? 'shield-checkmark-outline' :
                  key === 'CUSTOMER_REQUESTED_HOLD' ? 'pause-circle-outline' :
                  key === 'TRANSPORTATION_UNAVAILABLE' ? 'car-outline' :
                  key === 'DOCUMENTATION_PENDING' ? 'document-text-outline' :
                  key === 'PRICING_PO_CLARIFICATION' ? 'receipt-outline' : 'ellipsis-horizontal-circle-outline';
                return (
                  <Pressable
                    key={key}
                    onPress={() => setReasonCategory(key)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    className={`w-[48.5%] min-h-[58px] flex-row items-center rounded-xl border px-3 py-2.5 ${selected ? 'border-primary bg-primary/10' : 'border-border bg-background'}`}
                    style={selected ? { borderWidth: 1.5 } : undefined}
                  >
                    <View className={`w-8 h-8 rounded-lg items-center justify-center mr-2 ${selected ? 'bg-primary/15' : 'bg-card'}`}>
                      <Ionicons name={iconName as keyof typeof Ionicons.glyphMap} size={17} color={selected ? '#2563eb' : '#64748b'} />
                    </View>
                    <Text className={`flex-1 text-[11px] leading-4 ${selected ? 'text-primary font-semibold' : 'text-text'}`}>{label}</Text>
                    {selected ? <Ionicons name="checkmark-circle" size={17} color="#2563eb" /> : null}
                  </Pressable>
                );
              })}
            </View>
            {isOtherReason ? (
              <View className="mb-3">
                <Text className="text-xs font-bold text-text mb-2">Additional notes</Text>
                <TextInput
                  className="border border-border rounded-xl px-3 py-3 text-sm text-text min-h-[96px] bg-background"
                  multiline
                  textAlignVertical="top"
                  placeholder="Explain the reason for the partial dispatch (required)"
                  value={explanation}
                  onChangeText={setExplanation}
                  accessibilityLabel="Additional notes"
                />
              </View>
            ) : null}
            <View className="mb-1">
              <Text className="text-xs font-bold text-text mb-2">Expected resolution date</Text>
              <TextInput
                className="border border-border rounded-xl px-3 py-3 text-sm text-text bg-background"
                placeholder="YYYY-MM-DD (optional)"
                value={expectedResolutionAt}
                onChangeText={setExpectedResolutionAt}
                accessibilityLabel="Expected resolution date"
              />
              <Text className="text-[10px] text-muted mt-1">Applies to all affected outstanding lines.</Text>
            </View>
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