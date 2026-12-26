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
  return false;
}