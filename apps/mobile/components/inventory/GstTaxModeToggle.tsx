/**
 * GST (checked) ↔ Non-GST (unchecked) tax-mode control for IM invoice create.
 * Default is GST. When lockedNonGst, stays Non-GST and cannot be toggled.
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
  /** Compact helper under the row. */
  showHelper?: boolean;
};

export function GstTaxModeToggle({
  value,
  onChange,
  lockedNonGst = false,
  className,
  showHelper = true,
}: Props) {
  const effective: InvoiceTaxModeValue = lockedNonGst ? 'NON_GST' : value;
  const checked = effective === 'GST';

  return (
    <View className={className}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked, disabled: lockedNonGst }}
        accessibilityLabel={checked ? 'GST invoice' : 'Non-GST Bill of Supply'}
        disabled={lockedNonGst}
        onPress={() => {
          if (lockedNonGst) return;
          onChange(checked ? 'NON_GST' : 'GST');
        }}
        className={`flex-row items-center justify-between rounded-lg border border-border bg-surface px-3 py-2.5 ${
          lockedNonGst ? 'opacity-70' : ''
        }`}
      >
        <Text className={`text-sm font-semibold ${checked ? 'text-primary' : 'text-muted'}`}>
          GST
        </Text>
        <View
          className={`h-5 w-5 rounded border items-center justify-center mx-3 ${
            checked ? 'bg-primary border-primary' : 'border-border bg-card'
          }`}
        >
          {checked ? <Text className="text-white text-xs font-bold">✓</Text> : null}
        </View>
        <Text className={`text-sm font-semibold ${!checked ? 'text-primary' : 'text-muted'}`}>
          Non-GST
        </Text>
      </Pressable>
      {showHelper ? (
        <Text className="text-[11px] text-muted mt-1.5">
          {lockedNonGst
            ? 'No company GSTIN — Bill of Supply (BS-…) only.'
            : checked
              ? 'Checked = GST tax invoice (INV-…). Uncheck for Non-GST Bill of Supply (BS-…).'
              : 'No tax — Bill of Supply series (BS-…).'}
        </Text>
      ) : null}
    </View>
  );
}
