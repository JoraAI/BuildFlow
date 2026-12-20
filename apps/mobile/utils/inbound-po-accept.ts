import type { Router } from 'expo-router';
import { toast } from '@/components/ui';
import { inventorySalesHref } from '@/utils/navigation-paths';

/** Shared after PO inbox / mailroom accept — same toast and Sales → Orders focus as inbox. */
export function handleInboundOrderAccepted(
  router: Router,
  salesOrderId?: string | null,
  soNumber?: string,
) {
  toast.success(soNumber ? `Sales order ${soNumber} confirmed` : 'Sales order confirmed');
  if (salesOrderId) {
    router.push(inventorySalesHref({ tab: 'orders', focus: salesOrderId }) as never);
  }
}