import type { MailroomColumnId } from '@/services/inbound-orders.queries';

/** `?stage=` from checkout / confirm — narrow the board filter only on compact mailroom. */
export function mailroomRouteStageSelection(
  stage: MailroomColumnId,
  compactStages: boolean,
): { mobileStage: MailroomColumnId; boardFilterStage: MailroomColumnId | 'all' } {
  return compactStages
    ? { mobileStage: stage, boardFilterStage: stage }
    : { mobileStage: stage, boardFilterStage: 'all' };
}

/** After a completed drag/move, which stage should compact mailroom show? */
export function mailroomStageAfterTransition(
  source: MailroomColumnId,
  destination: MailroomColumnId,
  opts?: { dispatchHadPartialBalance?: boolean },
): MailroomColumnId {
  if (destination === 'to_be_dispatched' && source === 'po') {
    return 'to_be_dispatched';
  }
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