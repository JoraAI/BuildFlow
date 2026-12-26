import {
  MAILROOM_PARTIAL_REASON_LABELS,
  type MailroomPartialReasonCategory,
} from '@buildflow/shared';

/** Explanation stored on holds: category label unless OTHER (or explicit notes). */
export function mailroomPartialReasonExplanation(
  reasonCategory: MailroomPartialReasonCategory,
  notes: string,
): string {
  const trimmed = notes.trim();
  if (reasonCategory === 'OTHER') return trimmed;
  return trimmed || MAILROOM_PARTIAL_REASON_LABELS[reasonCategory];
}

export function mailroomPartialReasonNotesFromHold(
  reasonCategory: MailroomPartialReasonCategory,
  explanation: string,
): string {
  if (reasonCategory === 'OTHER') return explanation;
  const label = MAILROOM_PARTIAL_REASON_LABELS[reasonCategory];
  if (explanation.trim() === label) return '';
  return explanation;
}