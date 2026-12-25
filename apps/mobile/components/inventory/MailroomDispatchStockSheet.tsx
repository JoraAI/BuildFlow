/**
 * Enterprise mailroom — dispatch qty vs stock OUT shortfalls (last 30 days).
 */
import React, { useMemo } from 'react';
import { View, Text, Modal, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, toast } from '@/components/ui';
import {
  useMailroomDispatchStockReconciliation,
  type MailroomDispatchStockReconciliation,
} from '@/services/inbound-orders.queries';
import { errorMessageFromUnknown } from '@/utils/validation-errors';
import { apiDownload } from '@/lib/api-client';
import * as Sharing from 'expo-sharing';

type ReconciliationRow = MailroomDispatchStockReconciliation['rows'][number];

type Props = {
  visible: boolean;
  onClose: () => void;
};

export function MailroomDispatchStockSheet({ visible, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const report = useMailroomDispatchStockReconciliation(visible);
  const shortageRows = useMemo(
    () =>
      (report.data?.rows ?? []).filter((r: ReconciliationRow) => r.shortageQty > 0.0001),
    [report.data?.rows],
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 bg-surface" style={{ paddingTop: insets.top }}>
        <View className="px-4 py-3 border-b border-border flex-row items-center justify-between">
          <View className="flex-1 pr-3">
            <Text className="text-base font-semibold text-fg">Dispatch vs stock</Text>
            <Text className="text-xs text-muted mt-0.5">
              Confirmed mailroom dispatch qty compared to stock OUT on the challan (shortage = allowed
              when warehouse was low).
            </Text>
          </View>
          <Pressable onPress={onClose} accessibilityLabel="Close dispatch stock report">
            <Text className="text-sm text-primary font-medium">Done</Text>
          </Pressable>
        </View>

        {report.isLoading ? (
          <Text className="text-sm text-muted p-4">Loading reconciliation…</Text>
        ) : report.isError ? (
          <Text className="text-sm text-danger p-4">
            {errorMessageFromUnknown(report.error, 'Could not load dispatch stock reconciliation.')}
          </Text>
        ) : (
          <ScrollView className="flex-1 px-4 py-3" contentContainerStyle={{ paddingBottom: 32 }}>
            <View className="rounded-xl border border-border bg-card p-3 mb-3">
              <Text className="text-xs text-muted">
                {report.data?.summary.runCount ?? 0} runs · {report.data?.summary.lineCount ?? 0}{' '}
                challan lines · {report.data?.summary.shortageLineCount ?? 0} with warehouse shortfall
              </Text>
            </View>

            {shortageRows.length === 0 ? (
              <Text className="text-sm text-muted text-center py-8">
                No warehouse shortfalls in the last 30 days of mailroom dispatches.
              </Text>
            ) : (
              shortageRows.map((row: ReconciliationRow) => (
                <View
                  key={`${row.dcId}-${row.salesOrderLineId}-${row.itemName}`}
                  className="rounded-xl border border-warning/40 bg-warning/5 p-3 mb-2"
                >
                  <Text className="text-sm font-semibold text-fg">{row.itemName}</Text>
                  <Text className="text-xs text-muted mt-1">
                    {row.soNumber ?? 'SO'} · {row.customerName ?? 'Customer'} · Run {row.runNumber} ·{' '}
                    {row.dcNumber}
                  </Text>
                  <Text className="text-xs text-fg mt-2">
                    Dispatched {row.dispatchQty} {row.unit} · Stock OUT {row.stockOutQty.toFixed(3)}{' '}
                    {row.unit} · Short {row.shortageQty.toFixed(3)} {row.unit}
                  </Text>
                </View>
              ))
            )}

            <Button
              label="Download CSV"
              variant="secondary"
              size="sm"
              className="mt-4"
              onPress={() => {
                void (async () => {
                  try {
                    const uri = await apiDownload(
                      '/inventory/inbound-orders/mailroom-board/dispatch-stock-reconciliation/export.csv',
                      'mailroom-dispatch-stock.csv',
                      'text/csv',
                    );
                    if (uri && (await Sharing.isAvailableAsync())) {
                      await Sharing.shareAsync(uri, {
                        mimeType: 'text/csv',
                        UTI: 'public.comma-separated-values-text',
                      });
                    }
                    toast.success('CSV ready');
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : 'Could not download CSV');
                  }
                })();
              }}
            />
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}