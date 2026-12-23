import type { MailroomColumnId } from '@/services/inbound-orders.queries';

/** After a completed drag/move, which stage should compact mailroom show? */
export function mailroomStageAfterTransition(
  source: MailroomColumnId,
  destination: MailroomColumnId,
  opts?: { dispatchHadPartialBalance?: boolean },
): MailroomColumnId {
  if (destination === 'packing') {
    return 'packing';
  }
  if (destination === 'partial_dispatched') {
    return 'partial_dispatched';
  }
  if (destination === 'dispatched') {
    return opts?.dispatchHadPartialBalance ? 'partial_dispatched' : 'dispatched';
  }
  return destination;
}