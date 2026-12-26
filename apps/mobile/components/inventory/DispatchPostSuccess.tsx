import React from 'react';
import { View, Text, Modal, Pressable, ScrollView } from 'react-native';
import { Button } from '@/components/ui';
import type { DeliveryRun } from '@/services/sales.queries';
import { formatDateTimeLabel } from '@/utils/datetime-field';

export function DispatchPostSuccess({
  run,
  open,
  onClose,
  onInvoiceChallan,
  onViewChallans,
  onPlanAnother,
}: {
  run: DeliveryRun | null;
  open: boolean;
  onClose: () => void;
  onInvoiceChallan: (challan: {
    id: string;
    dcNumber: string;
    customerName: string;
    status: string;
  }) => void;
  onViewChallans: () => void;
  onPlanAnother: () => void;
}) {
  if (!run) return null;
  const challans = run.challans ?? [];
  const dispatchedLabel = formatDateTimeLabel(run.dispatchedAt ?? null);
  const firstBillable = challans.find((c) => c.salesOrderId && !c.invoice?.id);
  const transportHint =
    run.vehicles[0]?.transportMode === 'THIRD_PARTY' ? 'Hired transport' : 'Own Vehicle';

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/50 items-center justify-center p-4" onPress={onClose}>
        <Pressable
          className="bg-card rounded-2xl w-full max-w-lg max-h-[85vh] p-4"
          onPress={(e) => e.stopPropagation()}
        >
          <Text className="text-lg font-bold text-text">Ride started. Create the invoice?</Text>
          <Text className="text-sm text-muted mt-1">
            {run.runNumber} · started {dispatchedLabel}
          </Text>
          <Text className="text-xs text-muted mt-2">
            Challans are ready ({transportHint}). Make the invoice now, or do it later from the ride board or
            challan history.
          </Text>
          <ScrollView className="mt-3 max-h-64" nestedScrollEnabled>
            {challans.map((c) => {
              const invoiced = Boolean(c.invoice?.id);
              return (
                <View key={c.id} className="mb-2 p-3 rounded-xl border border-border">
                  <Text className="text-sm font-semibold text-text">
                    {c.dcNumber} · {c.customerName}
                  </Text>
                  <Text className="text-[11px] text-muted mt-0.5">
                    {transportHint}
                    {c.tentativeDeliveryAt
                      ? ` · Tentative reach ${formatDateTimeLabel(c.tentativeDeliveryAt)}`
                      : ''}
                    {invoiced ? ` · Invoice ${c.invoice!.invoiceNumber}` : ''}
                  </Text>
                  {!invoiced && c.salesOrderId ? (
                    <View className="mt-2">
                      <Button
                        label="Create invoice"
                        size="sm"
                        variant="accent"
                        onPress={() =>
                          onInvoiceChallan({
                            id: c.id,
                            dcNumber: c.dcNumber,
                            customerName: c.customerName,
                            status: c.status,
                          })
                        }
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </ScrollView>
          <View className="flex-row flex-wrap gap-2 mt-4">
            {firstBillable ? (
              <Button
                label="Create invoice"
                variant="accent"
                size="sm"
                onPress={() =>
                  onInvoiceChallan({
                    id: firstBillable.id,
                    dcNumber: firstBillable.dcNumber,
                    customerName: firstBillable.customerName,
                    status: firstBillable.status,
                  })
                }
              />
            ) : null}
            <Button label="Remind me later" variant="secondary" size="sm" onPress={onViewChallans} />
            <Button label="Skip for now" variant="ghost" size="sm" onPress={onClose} />
            <Button label="Plan another ride" variant="ghost" size="sm" onPress={onPlanAnother} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}