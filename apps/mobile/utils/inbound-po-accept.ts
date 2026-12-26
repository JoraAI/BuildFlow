import type { Router } from 'expo-router';
import { toast } from '@/components/ui';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';
import { inventorySalesHref } from '@/utils/navigation-paths';

/** Shared after PO inbox / mailroom accept — queue toast and next screen. */
export function handleInboundOrderAccepted(
  router: Router,
  salesOrderId?: string | null,
  soNumber?: string,
) {
  if (isEnterpriseImSurface()) {
    toast.success(
      soNumber
        ? `${soNumber} queued for dispatch — open To be dispatched on the mailroom board`
        : 'Order queued for dispatch',
    );
    router.push('/inventory/mailroom?stage=to_be_dispatched' as never);
    return;
  }
  toast.success(soNumber ? `Sales order ${soNumber} confirmed` : 'Sales order confirmed');
  if (salesOrderId) {
    router.push(inventorySalesHref({ tab: 'orders', focus: salesOrderId }) as never);
  }
}