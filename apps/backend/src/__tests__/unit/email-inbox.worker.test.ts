import { pickIngestibleEmailAttachments } from '../../services/email-inbox.worker';

describe('email inbox attachment filter', () => {
  it('keeps PDF and drops signature images', () => {
    const picked = pickIngestibleEmailAttachments([
      {
        filename: 'sig.png',
        contentType: 'image/png',
        content: Buffer.alloc(100),
        contentDisposition: 'inline',
      },
      {
        filename: 'order.pdf',
        contentType: 'application/pdf',
        content: Buffer.from('pdf'),
        contentDisposition: 'attachment',
      },
    ]);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.filename).toBe('order.pdf');
  });

  it('skips non-PO file attachments', () => {
    const picked = pickIngestibleEmailAttachments([
      {
        filename: 'promo.zip',
        contentType: 'application/zip',
        content: Buffer.alloc(5000),
        contentDisposition: 'attachment',
      },
    ]);
    expect(picked).toHaveLength(0);
  });
});