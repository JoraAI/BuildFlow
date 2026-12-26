import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MAILROOM_PARTIAL_REASON_LABELS, type MailroomPartialReasonCategory } from '@buildflow/shared';

const CATEGORIES = Object.entries(MAILROOM_PARTIAL_REASON_LABELS) as Array<
  [MailroomPartialReasonCategory, string]
>;

function categoryIcon(key: MailroomPartialReasonCategory): keyof typeof Ionicons.glyphMap {
  switch (key) {
    case 'STOCK_UNAVAILABLE':
      return 'cube-outline';
    case 'SUPPLIER_DELAY':
      return 'time-outline';
    case 'QUALITY_INSPECTION':
      return 'shield-checkmark-outline';
    case 'CUSTOMER_HOLD':
      return 'pause-circle-outline';
    case 'TRANSPORT_UNAVAILABLE':
      return 'car-outline';
    case 'DOCUMENTATION_PENDING':
      return 'document-text-outline';
    case 'PRICING_CLARIFICATION':
      return 'receipt-outline';
    default:
      return 'ellipsis-horizontal-circle-outline';
  }
}

type Props = {
  reasonCategory: MailroomPartialReasonCategory;
  onSelect: (category: MailroomPartialReasonCategory) => void;
};

export function MailroomPartialReasonCategoryGrid({ reasonCategory, onSelect }: Props) {
  return (
    <View className="flex-row flex-wrap justify-between gap-y-2 mb-4">
      {CATEGORIES.map(([key, label]) => {
        const selected = reasonCategory === key;
        return (
          <Pressable
            key={key}
            onPress={() => onSelect(key)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            className={`w-[48.5%] min-h-[58px] flex-row items-center rounded-xl border px-3 py-2.5 ${selected ? 'border-primary bg-primary/10' : 'border-border bg-background'}`}
            style={selected ? { borderWidth: 1.5 } : undefined}
          >
            <View
              className={`w-8 h-8 rounded-lg items-center justify-center mr-2 ${selected ? 'bg-primary/15' : 'bg-card'}`}
            >
              <Ionicons
                name={categoryIcon(key)}
                size={17}
                color={selected ? '#2563eb' : '#64748b'}
              />
            </View>
            <Text
              className={`flex-1 text-[11px] leading-4 ${selected ? 'text-primary font-semibold' : 'text-text'}`}
            >
              {label}
            </Text>
            {selected ? <Ionicons name="checkmark-circle" size={17} color="#2563eb" /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}