/**
 * Customer-sent PO upload (inbound) — creates a draft sales order, not a vendor purchase PO.
 */
import React from 'react';
import { View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Button, BusyOverlay } from '@/components/ui';
import { InboundPoUploadButtons } from '@/components/inventory/InboundPoUploadButtons';
import { useInboundPoUpload } from '@/hooks/useInboundPoUpload';

type Props = {
  className?: string;
};

export function CustomerPoUploadCard({ className }: Props) {
  const router = useRouter();
  const { pickUpload, pickPhoto, busy } = useInboundPoUpload({
    onUploaded: (row) => {
      const qs =
        row.status === 'NEEDS_REVIEW' || row.status === 'FAILED' ? `?review=${row.id}` : '';
      router.push(`/inventory/inbound-orders${qs}` as never);
    },
  });

  return (
    <Card className={`p-4 mb-3 ${className ?? ''}`}>
      <BusyOverlay visible={busy} />
      <Text className="text-sm font-semibold text-text">Customer purchase orders</Text>
      <Text className="text-xs text-muted mt-1 mb-3">
        POs from customers (upload, WhatsApp, or email) → AI draft → review in Incoming POs → confirm
        here as a sales order → challan → invoice.
      </Text>
      <InboundPoUploadButtons pickUpload={pickUpload} pickPhoto={pickPhoto} layout="stack" />
      <View className="h-2" />
      <Button
        label="Review incoming POs"
        variant="secondary"
        size="sm"
        onPress={() => router.push('/inventory/inbound-orders' as never)}
      />
    </Card>
  );
}