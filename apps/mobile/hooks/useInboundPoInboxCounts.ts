import { useMemo } from 'react';
import {
  useInboundOrders,
  type InboundOrderMessage,
} from '@/services/inbound-orders.queries';

/** Counts for PO inbox affordances (Sales card, nav hints). */
export function useInboundPoInboxCounts() {
  const { data, isLoading } = useInboundOrders();
  return useMemo(() => {
    const rows = data ?? [];
    const needsCheck = rows.filter(
      (r: InboundOrderMessage) =>
        r.status === 'NEEDS_REVIEW' ||
        r.status === 'FAILED' ||
        r.status === 'EXTRACTING' ||
        r.status === 'RECEIVED',
    ).length;
    return { needsCheck, total: rows.length, isLoading };
  }, [data, isLoading]);
}