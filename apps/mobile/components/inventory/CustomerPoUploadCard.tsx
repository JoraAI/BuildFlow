/**
 * Sales entry: customer POs are ingested and approved in PO inbox, not uploaded from here.
 */
import React from 'react';
import { View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Button, Badge } from '@/components/ui';
import { useInboundPoInboxCounts } from '@/hooks/useInboundPoInboxCounts';
import { useInboundOrders, type InboundOrderMessage } from '@/services/inbound-orders.queries';
import { inventorySalesHref } from '@/utils/navigation-paths';

const SALES_PO_INBOX_BLURB =
  'WhatsApp, email, and file uploads land in PO inbox first. After you map items and confirm, orders show here.';

type Props = {
  className?: string;
};

export function CustomerPoUploadCard({ className }: Props) {
  const router = useRouter();
  const { needsCheck } = useInboundPoInboxCounts();
  const inbound = useInboundOrders();
  const confirmedPos = (inbound.data ?? []).filter(
    (row: InboundOrderMessage) => row.status === 'ACCEPTED' && row.salesOrderId,
  );

  const inboxLabel =
    needsCheck > 0 ? `Open PO inbox (${needsCheck} to check)` : 'Open PO inbox';

  return (
    <Card className={`p-4 mb-3 ${className ?? ''}`}>
      <View className="flex-row items-start justify-between gap-2 mb-1">
        <Text className="text-sm font-semibold text-text flex-1">Customer POs</Text>
        {needsCheck > 0 ? <Badge label={`${needsCheck} in inbox`} color="warning" /> : null}
      </View>
      <Text className="text-xs text-muted mb-3">{SALES_PO_INBOX_BLURB}</Text>
      {confirmedPos.length > 0 ? (
        <Text className="text-xs text-muted mb-2">
          {confirmedPos.length} confirmed customer PO
          {confirmedPos.length === 1 ? '' : 's'}
          {confirmedPos[0]?.salesOrder?.soNumber
            ? ` (latest ${confirmedPos[0].salesOrder.soNumber})`
            : ''}
          .
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <Button
          label={inboxLabel}
          variant="accent"
          size="sm"
          onPress={() => router.push('/inventory/inbound-orders' as never)}
        />
        {confirmedPos[0]?.salesOrderId ? (
          <Button
            label="Open latest SO"
            variant="secondary"
            size="sm"
            onPress={() =>
              router.push(
                inventorySalesHref({ tab: 'orders', focus: confirmedPos[0]!.salesOrderId! }) as never,
              )
            }
          />
        ) : null}
      </View>
    </Card>
  );
}