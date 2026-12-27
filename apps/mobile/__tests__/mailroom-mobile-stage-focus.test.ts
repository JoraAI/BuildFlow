import {
  mailroomRouteStageSelection,
  mailroomStageAfterTransition,
} from '@/components/inventory/mailroom-mobile-stage-focus';

describe('mailroomRouteStageSelection', () => {
  it('narrows stage filter on compact mailroom (checkout redirect)', () => {
    expect(mailroomRouteStageSelection('to_be_dispatched', true)).toEqual({
      mobileStage: 'to_be_dispatched',
      boardFilterStage: 'to_be_dispatched',
    });
  });

  it('keeps all stages visible on desktop when route has ?stage=', () => {
    expect(mailroomRouteStageSelection('to_be_dispatched', false)).toEqual({
      mobileStage: 'to_be_dispatched',
      boardFilterStage: 'all',
    });
  });
});


describe('mailroomStageAfterTransition', () => {
  it('lands on packing after open PO queue moves to packing', () => {
    expect(mailroomStageAfterTransition('to_be_dispatched', 'packing')).toBe('packing');
  });

  it('lands on outstanding after partial-dispatch balance remains', () => {
    expect(
      mailroomStageAfterTransition('packing', 'dispatched', { dispatchHadPartialBalance: true }),
    ).toBe('partial_dispatched');
  });

  it('lands on dispatched when dispatch clears the PO', () => {
    expect(mailroomStageAfterTransition('packing', 'dispatched')).toBe('dispatched');
  });

  it('lands on outstanding when dragging into partial dispatched lane', () => {
    expect(mailroomStageAfterTransition('packing', 'partial_dispatched')).toBe('partial_dispatched');
  });

  it('returns to packing when outstanding PO returns from partial lane', () => {
    expect(mailroomStageAfterTransition('partial_dispatched', 'packing')).toBe('packing');
  });
});