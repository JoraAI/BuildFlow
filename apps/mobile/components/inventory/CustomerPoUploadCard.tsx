/**
 * Sales entry: customer POs are ingested and approved in PO inbox, not uploaded from here.
 */
import React from 'react';
import { View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Button, Badge } from '@/components/ui';
import { useInboundPoInboxCounts } from '@/hooks/useInboundPoInboxCounts';

const SALES_PO_INBOX_BLURB =
  'WhatsApp, email, and file uploads land in PO inbox first. After you map items and confirm, orders show here.';

type Props = {
  className?: string;
};

export function CustomerPoUploadCard({ className }: Props) {
  const router = useRouter();
  const { needsCheck } = useInboundPoInboxCounts();

  const inboxLabel =
    needsCheck > 0 ? `Open PO inbox (${needsCheck} to check)` : 'Open PO inbox';

  return (
    <Card className={`p-4 mb-3 ${className ?? ''}`}>
      <View className="flex-row items-start justify-between gap-2 mb-1">
        <Text className="text-sm font-semibold text-text flex-1">Customer POs</Text>
        {needsCheck > 0 ? <Badge label={`${needsCheck} in inbox`} color="warning" /> : null}
      </View>
      <Text className="text-xs text-muted mb-3">{SALES_PO_INBOX_BLURB}</Text>
      <Button
        label={inboxLabel}
        variant="accent"
        size="sm"
        onPress={() => router.push('/inventory/inbound-orders' as never)}
      />
    </Card>
  );
}