/** Five PO mailroom stages (UI column ids). */
export type MailroomStageId = 'po' | 'to_be_dispatched' | 'packing' | 'dispatched' | 'partial_dispatched';

export const MAILROOM_STAGE_ORDER: MailroomStageId[] = [
  'po',
  'to_be_dispatched',
  'packing',
  'dispatched',
  'partial_dispatched',
];

const ALLOWED: Record<MailroomStageId, MailroomStageId[]> = {
  po: ['to_be_dispatched'],
  to_be_dispatched: ['packing'],
  packing: ['dispatched', 'partial_dispatched'],
  partial_dispatched: ['packing', 'dispatched'],
  dispatched: [],
};

export function isMailroomStageTransitionAllowed(from: MailroomStageId, to: MailroomStageId): boolean {
  if (from === to) return false;
  return ALLOWED[from]?.includes(to) ?? false;
}

/** DB mailroom_lane values (legacy OPEN/PACKAGING names kept in Postgres). */
export type MailroomLaneDb = 'OPEN' | 'PACKAGING' | 'DISPATCHED' | 'PARTIAL_DISPATCHED';

export function mailroomStageFromLane(lane: MailroomLaneDb): MailroomStageId {
  switch (lane) {
    case 'OPEN':
      return 'to_be_dispatched';
    case 'PACKAGING':
      return 'packing';
    case 'DISPATCHED':
      return 'dispatched';
    case 'PARTIAL_DISPATCHED':
      return 'partial_dispatched';
    default:
      return 'to_be_dispatched';
  }
}

export function mailroomLaneForStage(stage: MailroomStageId): MailroomLaneDb | null {
  switch (stage) {
    case 'to_be_dispatched':
      return 'OPEN';
    case 'packing':
      return 'PACKAGING';
    case 'dispatched':
      return 'DISPATCHED';
    case 'partial_dispatched':
      return 'PARTIAL_DISPATCHED';
    default:
      return null;
  }
}