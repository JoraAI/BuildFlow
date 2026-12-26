/** True when the server already finished dispatch (safe to refresh the board). */
export function isMailroomDispatchAlreadyDoneError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { message?: string; status?: number };
  const m = (typeof err.message === 'string' ? err.message : '').toLowerCase();
  if (m.includes('already applied')) return true;
  if (m.includes('already completed')) return true;
  if (m.includes('already been dispatched')) return true;
  if (m.includes('already processed')) return true;
  if (err.status === 409 && m.includes('refresh')) return true;
  if (m.includes('transaction not found') && m.includes('transaction')) return true;
  if (m.includes('already been dispatched')) return true;
  return false;
}

/** Dispatch API hit Prisma interactive tx timeout — stock may have shipped; refresh before retrying. */
export function isMailroomDispatchTransactionLostError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { message?: string };
  const m = (typeof err.message === 'string' ? err.message : '').toLowerCase();
  return m.includes('transaction not found') || m.includes('transaction api error');
}