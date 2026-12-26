import { isMailroomDispatchAlreadyDoneError } from '@/utils/mailroom-dispatch-errors';

describe('isMailroomDispatchAlreadyDoneError', () => {
  it('detects already-applied dispatch document errors', () => {
    expect(
      isMailroomDispatchAlreadyDoneError({
        message: 'Dispatch document already applied',
        status: 400,
      }),
    ).toBe(true);
  });

  it('detects 409 refresh conflicts', () => {
    expect(
      isMailroomDispatchAlreadyDoneError({
        message: 'Dispatch document was already processed. Refresh the mailroom.',
        status: 409,
      }),
    ).toBe(true);
  });

  it('returns false for unrelated errors', () => {
    expect(
      isMailroomDispatchAlreadyDoneError({
        message: 'Only lines in Packing can be confirmed',
        status: 400,
      }),
    ).toBe(false);
  });
});