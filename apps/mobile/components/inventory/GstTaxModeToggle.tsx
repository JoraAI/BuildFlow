/**
 * Clear GST vs Non-GST (Bill of Supply) choice for IM invoice create.
 * Equal-width segmented control — active option is obvious (no ambiguous checkbox).
 * Default is GST. When lockedNonGst, Non-GST stays selected and GST is disabled.
 */
import React from 'react';
import { Pressable, Text, View } from 'react-native';

export type InvoiceTaxModeValue = 'GST' | 'NON_GST';

type Props = {
  value: InvoiceTaxModeValue;
  onChange: (next: InvoiceTaxModeValue) => void;
  /** Force Non-GST (e.g. company has no GSTIN). */
  lockedNonGst?: boolean;
  className?: string;
  showHelper?: boolean;
};

const OPTIONS: Array<{ value: InvoiceTaxModeValue; label: string; hint: string }> = [
  { value: 'GST', label: 'GST', hint: 'Tax invoice · INV-…' },
  { value: 'NON_GST', label: 'Non-GST', hint: 'Bill of Supply · BS-…' },
];

export function GstTaxModeToggle({
  value,
  onChange,
  lockedNonGst = false,
  className,
  showHelper = true,
}: Props) {
  const effective: InvoiceTaxModeValue = lockedNonGst ? 'NON_GST' : value;

  return (
    <View className={className}>
      <View
        className={`flex-row bg-surface rounded-lg p-0.5 border border-border ${
          lockedNonGst ? 'opacity-80' : ''
        }`}
        accessibilityRole="tablist"
      >
        {OPTIONS.map((opt) => {
          const active = effective === opt.value;
          const disabled = lockedNonGst && opt.value === 'GST';
          return (
            <Pressable
              key={opt.value}
              accessibilityRole="tab"
              accessibilityState={{ selected: active, disabled }}
              accessibilityLabel={`${opt.label}. ${opt.hint}`}
              disabled={disabled}
              onPress={() => {
                if (disabled) return;
                onChange(opt.value);
              }}
              className={`flex-1 py-2 px-2 rounded-md items-center ${
                active ? 'bg-card border border-border' : ''
              } ${disabled ? 'opacity-40' : ''}`}
            >
              <Text className={`text-sm font-semibold ${active ? 'text-primary' : 'text-muted'}`}>
                {opt.label}
              </Text>
              <Text
                className={`text-[10px] mt-0.5 text-center ${active ? 'text-primary/80' : 'text-muted'}`}
                numberOfLines={1}
              >
                {opt.hint}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {showHelper ? (
        <Text className="text-[11px] text-muted mt-1.5">
          {lockedNonGst
            ? 'No company GSTIN — only Non-GST (Bill of Supply) invoices.'
            : effective === 'GST'
              ? 'GST tax applies; number series INV-…'
              : 'No tax on this invoice; number series BS-…'}
        </Text>
      ) : null}
    </View>
  );
}
