import { tripTimeWindowsOverlap } from '../../services/delivery-run.service';

describe('tripTimeWindowsOverlap', () => {
  it('detects overlapping intervals', () => {
    const a0 = new Date('2026-06-01T10:00:00Z');
    const a1 = new Date('2026-06-01T14:00:00Z');
    const b0 = new Date('2026-06-01T13:00:00Z');
    const b1 = new Date('2026-06-01T16:00:00Z');
    expect(tripTimeWindowsOverlap(a0, a1, b0, b1)).toBe(true);
  });

  it('allows adjacent non-overlapping intervals', () => {
    const a0 = new Date('2026-06-01T10:00:00Z');
    const a1 = new Date('2026-06-01T12:00:00Z');
    const b0 = new Date('2026-06-01T12:00:00Z');
    const b1 = new Date('2026-06-01T14:00:00Z');
    expect(tripTimeWindowsOverlap(a0, a1, b0, b1)).toBe(true);
  });

  it('rejects separated intervals', () => {
    const a0 = new Date('2026-06-01T08:00:00Z');
    const a1 = new Date('2026-06-01T09:00:00Z');
    const b0 = new Date('2026-06-01T11:00:00Z');
    const b1 = new Date('2026-06-01T12:00:00Z');
    expect(tripTimeWindowsOverlap(a0, a1, b0, b1)).toBe(false);
  });
});