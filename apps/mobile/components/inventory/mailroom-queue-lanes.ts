import type { MailroomPoCard } from '@/services/inbound-orders.queries';
import type { ShipBySla } from '@buildflow/shared';

export type PoQueueLaneId = 'overdue' | 'due_soon' | 'on_track';

export const PO_QUEUE_LANES: Array<{
  lane: PoQueueLaneId;
  droppableId: string;
  title: string;
  subtitle: string;
  borderClass: string;
  headerClass: string;
}> = [
  {
    lane: 'overdue',
    droppableId: 'po-queue-overdue',
    title: 'Overdue',
    subtitle: 'Past ship-by date',
    borderClass: 'border-danger/40',
    headerClass: 'bg-danger/10',
  },
  {
    lane: 'due_soon',
    droppableId: 'po-queue-due-soon',
    title: 'Due soon',
    subtitle: 'Ship within 24 hours',
    borderClass: 'border-amber-500/40',
    headerClass: 'bg-amber-500/10',
  },
  {
    lane: 'on_track',
    droppableId: 'po-queue-on-track',
    title: 'On track',
    subtitle: 'On schedule',
    borderClass: 'border-border',
    headerClass: 'bg-surface',
  },
];

export function poCardLane(sla: ShipBySla): PoQueueLaneId {
  if (sla === 'overdue') return 'overdue';
  if (sla === 'due_soon') return 'due_soon';
  return 'on_track';
}

export function groupPoQueueByLane(poQueue: MailroomPoCard[]): Record<PoQueueLaneId, MailroomPoCard[]> {
  const out: Record<PoQueueLaneId, MailroomPoCard[]> = {
    overdue: [],
    due_soon: [],
    on_track: [],
  };
  for (const card of poQueue) {
    out[poCardLane(card.sla)].push(card);
  }
  return out;
}

export function isPoQueueDroppable(droppableId: string): boolean {
  return PO_QUEUE_LANES.some((l) => l.droppableId === droppableId);
}