import React from 'react';
import { View } from 'react-native';
import { LoadingSkeleton } from '@/components/ui';
import {
  useQuoteDetail,
  quoteLineCount,
  type Quote,
  type QuoteLine,
} from '@/services/inventory-gtm.queries';
import { DocumentLines, ExpandHint, type PreviewLine } from '@/components/inventory/DocumentLinePreview';
import { formatINR } from '@/utils/format';

export function QuoteLinesExpand({
  quote,
  expanded,
  onToggle,
  className = 'mt-3 pt-2.5 border-t border-border/60',
}: {
  quote: Quote;
  expanded: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const { data: detail, isLoading } = useQuoteDetail(quote.id, expanded);
  const lines = detail?.lines ?? [];
  const count = expanded && detail ? lines.length : quoteLineCount(quote);
  const preview: PreviewLine[] = lines.map((l: QuoteLine) => ({
    key: l.id,
    name: l.itemName,
    qty: `${Number(l.quantity)} ${l.unit}`,
    meta: formatINR(Number(l.amount)),
  }));

  return (
    <View className={className}>
      <ExpandHint expanded={expanded} count={count} onPress={onToggle} />
      {expanded && isLoading ? (
        <LoadingSkeleton className="h-16 rounded-lg mt-2" />
      ) : expanded ? (
        <DocumentLines lines={preview} />
      ) : null}
    </View>
  );
}