import {
  mobileDockVisualAfterMoveResult,
  shouldReleaseMobileWorkflowLock,
} from '@/components/inventory/mailroom-mobile-dock-lifecycle';

describe('mailroom mobile dock lifecycle', () => {
  it('releases workflow lock after completed or failed moves, not during confirmation', () => {
    expect(shouldReleaseMobileWorkflowLock({ awaitingConfirmation: false, moveStale: false })).toBe(
      true,
    );
    expect(shouldReleaseMobileWorkflowLock({ awaitingConfirmation: true, moveStale: false })).toBe(
      false,
    );
    expect(shouldReleaseMobileWorkflowLock({ awaitingConfirmation: false, moveStale: true })).toBe(
      false,
    );
  });

  it('maps API outcomes to dock visuals', () => {
    expect(mobileDockVisualAfterMoveResult('completed')).toBe('accepted');
    expect(mobileDockVisualAfterMoveResult('confirmation')).toBe('closing');
    expect(mobileDockVisualAfterMoveResult('failed')).toBe('error');
  });
});