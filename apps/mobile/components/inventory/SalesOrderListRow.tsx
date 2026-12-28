import React, { useMemo } from 'react';
import { View, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Badge, LoadingSkeleton, toast, type OverflowMenuItem } from '@/components/ui';
import { RowActionsMenu } from '@/components/inventory/RowActionsMenu';
import {
  useSalesOrder,
  salesOrderLineCount,
  type SalesOrder,
  type SalesOrderLine,
} from '@/services/sales.queries';
import {
  PartyLabel,
  DocumentLines,
  ExpandHint,
  type PreviewLine,
} from '@/components/inventory/DocumentLinePreview';
import { downloadReportPdf } from '@/services/report-download';
import { inventoryInvoicesHref } from '@/utils/navigation-paths';

const STATUS_COLOR: Record<string, 'success' | 'warning' | 'neutral' | 'danger'> = {
  DRAFT: 'neutral',
  CONFIRMED: 'warning',
  DELIVERED: 'success',
  INVOICED: 'success',
  CANCELLED: 'danger',
};

export function SalesOrderListRow({
  item,
  expanded,
  tableMode,
  focusedClassName,
  busy,
  run,
  onToggleExpand,
  onInvoice,
  onOpenDeliveries,
  soAction,
  createChallan,
}: {
  item: SalesOrder;
  expanded: boolean;
  tableMode: boolean;
  focusedClassName: string;
  busy: boolean;
  run: (fn: () => Promise<void>) => void;
  onToggleExpand: () => void;
  onInvoice: () => void;
  onOpenDeliveries: () => void;
  soAction: {
    mutateAsync: (p: { id: string; action: 'confirm' | 'cancel' }) => Promise<unknown>;
  };
  createChallan: { mutateAsync: (p: { salesOrderId: string }) => Promise<unknown> };
}) {
  const router = useRouter();
  const needsLines =
    expanded || item.status === 'CONFIRMED' || item.status === 'DELIVERED';
  const { data: detail, isLoading: linesLoading } = useSalesOrder(item.id, needsLines);
  const lines = detail?.lines ?? item.lines ?? [];

  const hasDraftChallan = item.deliveryChallans.some((d) => d.status === 'DRAFT');
  const allDelivered =
    lines.length > 0 &&
    lines.every((l: SalesOrderLine) => Number(l.deliveredQty) >= Number(l.quantity) - 0.0001);
  const delivered = item.deliveryChallans.some(
    (d) => d.status === 'DISPATCHED' || d.status === 'DELIVERED',
  );

  const previewLines: PreviewLine[] = lines.map((l: SalesOrderLine) => ({
    key: l.id,
    name: l.itemName,
    qty: `${Number(l.quantity)} ${l.unit}`,
    meta: `₹${Number(l.amount).toFixed(2)}`,
  }));

  const lineCount = expanded && detail ? lines.length : salesOrderLineCount(item);

  const linesPreview = (
    <View className={tableMode ? 'px-4 pb-3' : 'mt-2'}>
      <ExpandHint expanded={expanded} count={lineCount} onPress={onToggleExpand} />
      {expanded && linesLoading ? (
        <LoadingSkeleton className="h-16 rounded-lg mt-2" />
      ) : expanded ? (
        <DocumentLines lines={previewLines} />
      ) : null}
    </View>
  );

  const menuItems: OverflowMenuItem[] = useMemo(() => {
    const items: OverflowMenuItem[] = [
      {
        key: 'pdf',
        label: 'Download PDF',
        icon: 'download-outline',
        onPress: () =>
          void downloadReportPdf(
            `/inventory/pdf/sales-orders/${item.id}`,
            `so-${item.soNumber}.pdf`,
          ),
      },
    ];
    if (item.status === 'DRAFT') {
      items.push({
        key: 'confirm',
        label: 'Confirm order',
        icon: 'checkmark-circle-outline',
        onPress: () =>
          void run(async () => {
            await soAction.mutateAsync({ id: item.id, action: 'confirm' });
            toast.success('Order confirmed');
          }),
      });
    }
    if (item.status === 'CONFIRMED' && hasDraftChallan) {
      items.push({
        key: 'draft-dc',
        label: 'View draft challan',
        icon: 'document-outline',
        onPress: onOpenDeliveries,
      });
    }
    if (item.status === 'CONFIRMED' && !hasDraftChallan && !allDelivered) {
      items.push({
        key: 'challan',
        label: 'Create challan',
        icon: 'add-circle-outline',
        onPress: () =>
          void run(async () => {
            await createChallan.mutateAsync({ salesOrderId: item.id });
            toast.success('Challan created - dispatch to move stock');
            onOpenDeliveries();
          }),
      });
    }
    if ((item.status === 'CONFIRMED' || item.status === 'DELIVERED') && delivered) {
      items.push({
        key: 'invoice',
        label: 'Create invoice',
        icon: 'receipt-outline',
        tone: 'accent',
        onPress: onInvoice,
      });
    }
    if (item.status === 'INVOICED') {
      items.push({
        key: 'invoices',
        label: 'Go to invoices',
        icon: 'open-outline',
        onPress: () => router.push(inventoryInvoicesHref({ q: item.customerName }) as never),
      });
    }
    if (item.status === 'CONFIRMED' || item.status === 'DELIVERED') {
      items.push({
        key: 'cancel',
        label: 'Cancel order',
        icon: 'close-circle-outline',
        tone: 'danger',
        onPress: () =>
          void run(async () => {
            await soAction.mutateAsync({ id: item.id, action: 'cancel' });
            toast.info('Order cancelled');
          }),
      });
    }
    return items;
  }, [
    allDelivered,
    createChallan,
    delivered,
    hasDraftChallan,
    item,
    onInvoice,
    onOpenDeliveries,
    router,
    run,
    soAction,
  ]);

  if (tableMode) {
    return (
      <View
        className={`mb-2 rounded-xl border border-border bg-card overflow-hidden ${focusedClassName}`}
      >
        <View className="flex-row items-center px-4 py-4">
          <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.soNumber}</Text>
          <Text className="flex-[1.4] text-sm text-text pr-2" numberOfLines={1}>
            {item.customerName}
          </Text>
          <View className="flex-1">
            <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
          </View>
          <Text className="flex-1 text-sm font-semibold text-text text-right">
            ₹{Number(item.total).toFixed(2)}
          </Text>
          <View className="flex-[1.6] flex-row justify-end pl-2">
            <RowActionsMenu items={menuItems} title={item.soNumber} />
          </View>
        </View>
        {linesPreview}
      </View>
    );
  }

  return (
    <Card className={`mb-2 p-4 ${focusedClassName}`}>
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1 min-w-0">
          <Text className="text-sm font-bold text-text">{item.soNumber}</Text>
          <PartyLabel kind="customer" name={item.customerName} />
          <Text className="text-[11px] text-muted mt-0.5">Total ₹{Number(item.total).toFixed(2)}</Text>
        </View>
        <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
      </View>
      {linesPreview}
      {item.notes?.includes('AUTO_STOCK_ISSUE') ? (
        <Text className="text-[11px] text-muted mt-1">Counter sale from stock issue - already invoiced</Text>
      ) : null}
      <View className="flex-row justify-end mt-3 pt-2 border-t border-border/60">
        <RowActionsMenu items={menuItems} title={item.soNumber} />
      </View>
    </Card>
  );
}