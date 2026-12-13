/** Clerk-facing ride label (immutable after create). */
export function rideDisplayName(run: { rideName?: string | null; runNumber: string }): string {
  const name = run.rideName?.trim();
  return name && name.length > 0 ? name : run.runNumber;
}