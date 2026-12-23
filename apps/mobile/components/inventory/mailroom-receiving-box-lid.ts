import type { WorkflowDockState } from '@/components/inventory/workflow-dock-state';

/** Target lid openness: 0 = fully closed, 1 = fully open (~50°). */
export function receivingBoxLidOpenTarget(state: WorkflowDockState): number {
  switch (state) {
    case 'receiving':
    case 'po-entering':
    case 'consuming':
      return 1;
    case 'closing':
    case 'accepted':
    case 'error':
    case 'hidden':
    case 'idle':
    case 'entering':
      return 0;
    default:
      return 0;
  }
}

export function receivingBoxLidShouldAnimateOpen(state: WorkflowDockState): boolean {
  return receivingBoxLidOpenTarget(state) === 1;
}