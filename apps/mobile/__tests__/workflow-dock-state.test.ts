import {
  canTransitionWorkflowDockState,
  transitionWorkflowDockState,
  type WorkflowDockState,
} from '../components/inventory/workflow-dock-state';

describe('workflow dock state controller', () => {
  it('accepts the full receive, consume, close, accept lifecycle', () => {
    const lifecycle: WorkflowDockState[] = [
      'hidden',
      'entering',
      'idle',
      'receiving',
      'po-entering',
      'consuming',
      'closing',
      'accepted',
    ];
    for (let index = 1; index < lifecycle.length; index += 1) {
      expect(canTransitionWorkflowDockState(lifecycle[index - 1], lifecycle[index])).toBe(true);
      expect(
        transitionWorkflowDockState(lifecycle[index - 1], lifecycle[index]),
      ).toBe(lifecycle[index]);
    }
  });

  it('allows a fast drag to begin receiving before entrance settles', () => {
    expect(canTransitionWorkflowDockState('hidden', 'receiving')).toBe(true);
    expect(transitionWorkflowDockState('hidden', 'receiving')).toBe('receiving');
  });

  it('ignores stale or invalid completions', () => {
    expect(canTransitionWorkflowDockState('idle', 'accepted')).toBe(false);
    expect(transitionWorkflowDockState('idle', 'accepted')).toBe('idle');
    expect(transitionWorkflowDockState('closing', 'error')).toBe('error');
  });

  it('can recover from terminal feedback for another operation', () => {
    expect(transitionWorkflowDockState('accepted', 'idle')).toBe('idle');
    expect(transitionWorkflowDockState('error', 'entering')).toBe('entering');
  });
});
