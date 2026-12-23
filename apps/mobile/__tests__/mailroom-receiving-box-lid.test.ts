import {
  receivingBoxLidOpenTarget,
  receivingBoxLidShouldAnimateOpen,
} from '../components/inventory/mailroom-receiving-box-lid';

describe('receiving box lid openness', () => {
  it('keeps the lid closed when idle', () => {
    expect(receivingBoxLidOpenTarget('idle')).toBe(0);
    expect(receivingBoxLidShouldAnimateOpen('idle')).toBe(false);
  });

  it('opens the lid while hovering or receiving', () => {
    expect(receivingBoxLidOpenTarget('receiving')).toBe(1);
    expect(receivingBoxLidOpenTarget('po-entering')).toBe(1);
    expect(receivingBoxLidOpenTarget('consuming')).toBe(1);
  });

  it('closes the lid during closing and terminal feedback', () => {
    expect(receivingBoxLidOpenTarget('closing')).toBe(0);
    expect(receivingBoxLidOpenTarget('accepted')).toBe(0);
    expect(receivingBoxLidOpenTarget('error')).toBe(0);
  });
});