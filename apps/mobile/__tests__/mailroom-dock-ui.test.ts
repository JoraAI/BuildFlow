import { deriveDockStationState, mailroomDockStationCopy } from '../components/inventory/mailroom-dock-ui';

describe('mailroom dock station UI helpers', () => {
  it('opens only the hovered destination while idle', () => {
    expect(deriveDockStationState('idle', true)).toBe('receiving');
    expect(deriveDockStationState('idle', false)).toBe('idle');
  });

  it('preserves in-flight drop states over hover', () => {
    expect(deriveDockStationState('po-entering', false)).toBe('po-entering');
    expect(deriveDockStationState('consuming', true)).toBe('consuming');
    expect(deriveDockStationState('closing', true)).toBe('closing');
  });

  it('switches hover from one packing destination copy to another', () => {
    const dispatched = mailroomDockStationCopy('dispatched');
    const partial = mailroomDockStationCopy('partial_dispatched');
    expect(dispatched.tone).not.toBe(partial.tone);
    expect(dispatched.label).toBe('Dispatched');
    expect(partial.label).toBe('Partial dispatch');
    expect(dispatched.description).toContain('Complete');
    expect(partial.description).toContain('balance');
  });

  it('does not show success while still receiving', () => {
    expect(deriveDockStationState('receiving', false)).toBe('receiving');
    expect(deriveDockStationState('error', false)).toBe('error');
  });
});