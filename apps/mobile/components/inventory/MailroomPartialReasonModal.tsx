/**
 * Capture one operation-level reason when moving a PO to Outstanding items.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Modal, ScrollView, TextInput, KeyboardAvoidingView, Platform, useWindowDimensions } from 'react-native';
import { type MailroomPartialReasonCategory } from '@buildflow/shared';
import { Button } from '@/components/ui';
import type { MailroomBoardLine, MailroomPartialHoldView } from '@/services/inbound-orders.queries';
import { MailroomPartialReasonCategoryGrid } from '@/components/inventory/MailroomPartialReasonCategoryGrid';
import {
  mailroomPartialReasonExplanation,
  mailroomPartialReasonNotesFromHold,
} from '@/components/inventory/mailroom-partial-reason-helpers';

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
  /** Move to Outstanding (default) or update an existing hold. */
  mode?: 'move' | 'edit';
  busy?: boolean;
  onClose: () => void;
  onSubmit: (rows: PartialReasonRow[]) => void | Promise<void>;
};

function holdFromLine(line: MailroomBoardLine): MailroomPartialHoldView | undefined {
  return line.partialHold;
}

export function MailroomPartialReasonModal({
  visible,
  lines,
  mode = 'move',
  busy,
  onClose,
  onSubmit,
}: Props) {
  const [reasonCategory, setReasonCategory] = useState<MailroomPartialReasonCategory>('STOCK_UNAVAILABLE');
  const [explanation, setExplanation] = useState('');
  const [expectedResolutionAt, setExpectedResolutionAt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const wasVisibleRef = useRef(false);
  const { height: viewportHeight, width: viewportWidth } = useWindowDimensions();
  const isOtherReason = reasonCategory === 'OTHER';

  // Initialize only when the sheet opens — not when parent rebuilds `lines` each render.
  useEffect(() => {
    const opening = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible) {
      setSubmitting(false);
      setReasonCategory('STOCK_UNAVAILABLE');
      setExplanation('');
      setExpectedResolutionAt('');
      return;
    }
    if (!opening) return;
    const hold = lines.length === 1 ? holdFromLine(lines[0]!) : undefined;
    if (mode === 'edit' && hold) {
      const cat = hold.reasonCategory as MailroomPartialReasonCategory;
      setReasonCategory(cat);
      setExplanation(mailroomPartialReasonNotesFromHold(cat, hold.explanation));
      setExpectedResolutionAt(hold.expectedResolutionAt?.slice(0, 10) ?? '');
      return;
    }
    setReasonCategory('STOCK_UNAVAILABLE');
    setExplanation('');
    setExpectedResolutionAt('');
  }, [visible, lines, mode]);

  const showNotesField = isOtherReason || mode === 'edit';
  const notesRequired = isOtherReason;

  const formBusy = Boolean(busy) || submitting;

  const submit = () => {
    void (async () => {
      if (formBusy) return;
      if (notesRequired && !explanation.trim()) return;
      const resolvedExplanation = mailroomPartialReasonExplanation(reasonCategory, explanation);
      const payload = lines.map((line) => ({
        salesOrderLineId: line.salesOrderLineId,
        itemName: line.itemName,
        remainingQty: line.remainingQty,
        unit: line.unit,
        reasonCategory,
        explanation: resolvedExplanation,
        expectedResolutionAt: expectedResolutionAt.trim(),
      }));
      setSubmitting(true);
      try {
        await onSubmit(payload);
      } finally {
        setSubmitting(false);
      }
    })();
  };

  const title = mode === 'edit' ? 'Edit hold reason' : 'Outstanding items reason';
  const subtitle =
    mode === 'edit'
      ? 'Update the category or notes for this outstanding line. Changes are recorded in the audit history.'
      : 'Select the reason for the outstanding quantities. This reason will be recorded against every affected line.';
  const submitLabel = mode === 'edit' ? 'Save reason' : 'Save & move';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={formBusy ? () => {} : onClose}
      statusBarTranslucent
    >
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
            <Text className="text-base font-bold text-text">{title}</Text>
            <Text className="text-xs text-muted mt-1">{subtitle}</Text>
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
            <MailroomPartialReasonCategoryGrid
              reasonCategory={reasonCategory}
              onSelect={setReasonCategory}
            />
            {showNotesField ? (
              <View className="mb-3">
                <Text className="text-xs font-bold text-text mb-2">
                  {isOtherReason ? 'Additional notes' : 'Notes (optional)'}
                </Text>
                <TextInput
                  className="border border-border rounded-xl px-3 py-3 text-sm text-text min-h-[96px] bg-background"
                  multiline
                  textAlignVertical="top"
                  placeholder={
                    isOtherReason
                      ? 'Explain the reason for the outstanding quantity (required)'
                      : 'Add detail beyond the category label (optional)'
                  }
                  value={explanation}
                  onChangeText={setExplanation}
                  accessibilityLabel="Hold reason notes"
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
            <Button variant="secondary" label="Cancel" onPress={onClose} disabled={formBusy} className="flex-1" />
            <Button
              label={submitLabel}
              onPress={submit}
              loading={formBusy}
              disabled={formBusy || (notesRequired && !explanation.trim())}
              className="flex-1"
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}