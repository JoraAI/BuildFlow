/**
 * Customer-sent PO upload (inbound) — creates a draft sales order, not a vendor purchase PO.
 */
import React from 'react';
import { View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Button, BusyOverlay, Badge } from '@/components/ui';
import { InboundPoUploadButtons } from '@/components/inventory/InboundPoUploadButtons';
import { useInboundPoUpload } from '@/hooks/useInboundPoUpload';
import { useInboundPoInboxCounts } from '@/hooks/useInboundPoInboxCounts';
import { INBOUND_INBOX_SUBTITLE } from '@/utils/inbound-po-labels';

type Props = {
  className?: string;
};

export function CustomerPoUploadCard({ className }: Props) {
  const router = useRouter();
  const { needsCheck } = useInboundPoInboxCounts();
  const { pickUpload, pickPhoto, busy } = useInboundPoUpload({
    onUploaded: (row) => {
      const qs =
        row.status === 'NEEDS_REVIEW' || row.status === 'FAILED' ? `?review=${row.id}` : '';
      router.push(`/inventory/inbound-orders${qs}` as never);
    },
  });

  const inboxLabel =
    needsCheck > 0 ? `Check PO inbox (${needsCheck})` : 'Open PO inbox';

  return (
    <Card className={`p-4 mb-3 ${className ?? ''}`}>
      <BusyOverlay visible={busy} />
      <View className="flex-row items-start justify-between gap-2 mb-1">
        <Text className="text-sm font-semibold text-text flex-1">Customer POs</Text>
        {needsCheck > 0 ? <Badge label={`${needsCheck} to check`} color="warning" /> : null}
      </View>
      <Text className="text-xs text-muted mb-3">{INBOUND_INBOX_SUBTITLE}</Text>
      <InboundPoUploadButtons pickUpload={pickUpload} pickPhoto={pickPhoto} layout="stack" />
      <View className="h-2" />
      <Button
        label={inboxLabel}
        variant="secondary"
        size="sm"
        onPress={() => router.push('/inventory/inbound-orders' as never)}
      />
    </Card>
  );
}