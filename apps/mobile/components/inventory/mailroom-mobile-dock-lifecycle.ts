export function shouldReleaseMobileWorkflowLock(opts: {
  awaitingConfirmation: boolean;
  moveStale: boolean;
}): boolean {
  return !opts.awaitingConfirmation && !opts.moveStale;
}

export function mobileDockVisualAfterMoveResult(
  result: 'completed' | 'confirmation' | 'failed',
): 'accepted' | 'closing' | 'error' {
  if (result === 'completed') return 'accepted';
  if (result === 'confirmation') return 'closing';
  return 'error';
}