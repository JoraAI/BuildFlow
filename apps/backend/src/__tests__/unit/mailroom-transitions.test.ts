import {
  isMailroomStageTransitionAllowed,
  mailroomLaneForStage,
  mailroomStageFromLane,
} from '@buildflow/shared';

describe('mailroom stage transitions (shared)', () => {
  it('allows incoming PO accept path (po → to be dispatched)', () => {
    expect(isMailroomStageTransitionAllowed('po', 'to_be_dispatched')).toBe(true);
    expect(isMailroomStageTransitionAllowed('po', 'packing')).toBe(false);
  });

  it('allows fulfillment lane moves used by email, WhatsApp, checkout, and quote SOs', () => {
    expect(isMailroomStageTransitionAllowed('to_be_dispatched', 'packing')).toBe(true);
    expect(isMailroomStageTransitionAllowed('packing', 'dispatched')).toBe(true);
    expect(isMailroomStageTransitionAllowed('packing', 'partial_dispatched')).toBe(true);
    expect(isMailroomStageTransitionAllowed('partial_dispatched', 'packing')).toBe(true);
    expect(isMailroomStageTransitionAllowed('partial_dispatched', 'dispatched')).toBe(true);
  });

  it('blocks skipping packing or moving backward from dispatched', () => {
    expect(isMailroomStageTransitionAllowed('to_be_dispatched', 'dispatched')).toBe(false);
    expect(isMailroomStageTransitionAllowed('to_be_dispatched', 'partial_dispatched')).toBe(false);
    expect(isMailroomStageTransitionAllowed('dispatched', 'packing')).toBe(false);
    expect(isMailroomStageTransitionAllowed('packing', 'to_be_dispatched')).toBe(false);
  });

  it('maps DB lanes to UI stages for patch lane API', () => {
    expect(mailroomStageFromLane('OPEN')).toBe('to_be_dispatched');
    expect(mailroomStageFromLane('PACKAGING')).toBe('packing');
    expect(mailroomLaneForStage('to_be_dispatched')).toBe('OPEN');
    expect(mailroomLaneForStage('packing')).toBe('PACKAGING');
  });
});