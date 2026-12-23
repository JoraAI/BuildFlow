import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';
import type { WorkflowDockState } from '@/components/inventory/workflow-dock-state';

export type MailroomDockStationCopy = {
  label: string;
  description: string;
  tone: string;
  lidTint: string;
  cavityTint: string;
};

/** Incoming customer PO — drag to review (not a mailroom lane). */
export function mailroomIncomingReviewDockCopy(): MailroomDockStationCopy {
  return {
    label: 'Incoming PO',
    description: 'Review & receive',
    tone: '#0891b2',
    lidTint: '#f8fafc',
    cavityTint: '#a5f3fc',
  };
}

/** Destination chrome for workflow docking stations (mobile only). */
export function mailroomDockStationCopy(target: MailroomColumnId): MailroomDockStationCopy {
  if (target === 'packing') {
    return {
      label: 'Packing',
      description: 'Prepare shipment',
      tone: '#5145cd',
      lidTint: '#ede9fe',
      cavityTint: '#ddd6fe',
    };
  }
  if (target === 'dispatched') {
    return {
      label: 'Dispatched',
      description: 'Complete shipment',
      tone: '#087f5b',
      lidTint: '#d3f9e9',
      cavityTint: '#b2f2e5',
    };
  }
  if (target === 'partial_dispatched') {
    return {
      label: 'Outstanding items',
      description: 'Balance still to ship',
      tone: '#b66a08',
      lidTint: '#fff3d6',
      cavityTint: '#ffe8cc',
    };
  }
  return {
    label: 'Destination',
    description: 'Move PO here',
    tone: '#334155',
    lidTint: '#f1f5f9',
    cavityTint: '#e2e8f0',
  };
}

/**
 * Maps stored dock state + hover hit-testing to the station state passed to the visual.
 * Hover only opens the lid for idle/entering stations; in-flight drop states are preserved.
 */
export function deriveDockStationState(
  stored: WorkflowDockState | undefined,
  pointerOverTarget: boolean,
): WorkflowDockState {
  const base = stored ?? 'idle';
  if (
    pointerOverTarget &&
    (base === 'idle' || base === 'entering' || base === 'hidden')
  ) {
    return 'receiving';
  }
  return base;
}