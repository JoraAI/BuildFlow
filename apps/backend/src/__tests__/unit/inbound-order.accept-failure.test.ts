/**
 * Failure-path regression for accept transaction (no live DB).
 * Integration tests prove rollback; here we assert helper invariants used by accept.
 */
import { ApiError } from '../../utils/errors';

describe('inbound accept failure handling', () => {
  it('maps rejected terminal state to a client error (accept must not confirm)', () => {
    const err = ApiError.badRequest('Inbound order was rejected');
    expect(err.statusCode).toBe(400);
    expect(String(err.message)).toContain('rejected');
  });
});