export type WorkflowDockState =
  | 'hidden'
  | 'entering'
  | 'idle'
  | 'receiving'
  | 'po-entering'
  | 'consuming'
  | 'closing'
  | 'accepted'
  | 'error';

const transitions: Record<WorkflowDockState, readonly WorkflowDockState[]> = {
  hidden: ['entering', 'idle', 'receiving'],
  entering: ['idle', 'receiving', 'hidden', 'error'],
  idle: ['entering', 'receiving', 'hidden'],
  receiving: ['po-entering', 'closing', 'error', 'idle'],
  'po-entering': ['consuming', 'error', 'idle'],
  consuming: ['closing', 'accepted', 'error', 'idle'],
  closing: ['accepted', 'error', 'idle'],
  accepted: ['idle', 'entering', 'hidden'],
  error: ['idle', 'entering', 'hidden'],
};

/** Validated station transition. Invalid/stale async completions are ignored. */
export function transitionWorkflowDockState(
  current: WorkflowDockState | undefined,
  next: WorkflowDockState,
): WorkflowDockState {
  const from = current ?? 'hidden';
  return from === next || transitions[from].includes(next) ? next : from;
}

export function canTransitionWorkflowDockState(
  current: WorkflowDockState | undefined,
  next: WorkflowDockState,
): boolean {
  const from = current ?? 'hidden';
  return from === next || transitions[from].includes(next);
}
