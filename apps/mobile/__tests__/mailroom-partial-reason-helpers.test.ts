import {
  mailroomPartialReasonExplanation,
  mailroomPartialReasonNotesFromHold,
} from '@/components/inventory/mailroom-partial-reason-helpers';

describe('mailroomPartialReasonExplanation', () => {
  it('uses label when notes empty for standard categories', () => {
    expect(mailroomPartialReasonExplanation('STOCK_UNAVAILABLE', '')).toBe('Stock unavailable');
    expect(mailroomPartialReasonExplanation('SUPPLIER_DELAY', '  ')).toBe('Supplier delay');
  });

  it('uses notes for OTHER and optional overrides', () => {
    expect(mailroomPartialReasonExplanation('OTHER', 'Custom hold')).toBe('Custom hold');
    expect(mailroomPartialReasonExplanation('STOCK_UNAVAILABLE', 'Bin A empty')).toBe('Bin A empty');
  });
});

describe('mailroomPartialReasonNotesFromHold', () => {
  it('round-trips OTHER explanations', () => {
    expect(mailroomPartialReasonNotesFromHold('OTHER', 'Waiting on buyer')).toBe('Waiting on buyer');
  });

  it('clears label-only explanations for display', () => {
    expect(mailroomPartialReasonNotesFromHold('STOCK_UNAVAILABLE', 'Stock unavailable')).toBe('');
    expect(mailroomPartialReasonNotesFromHold('STOCK_UNAVAILABLE', 'Bin empty')).toBe('Bin empty');
  });
});