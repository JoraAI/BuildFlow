import {
  isIngestibleEmailAttachment,
  pickIngestibleEmailAttachments,
} from '../../services/email-inbox.worker';

describe('email inbox attachment filter', () => {
  it('accepts PDF and excel attachments', () => {
    expect(
      isIngestibleEmailAttachment({
        filename: 'po.pdf',
        contentType: 'application/pdf',
        content: Buffer.from('x'),
        contentDisposition: 'attachment',
      }),
    ).toBe(true);
    expect(
      isIngestibleEmailAttachment({
        filename: 'lines.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        content: Buffer.from('x'),
      }),
    ).toBe(true);
  });

  it('skips tiny inline signature images but keeps larger images', () => {
    expect(
      isIngestibleEmailAttachment({
        filename: 'logo.png',
        contentType: 'image/png',
        content: Buffer.alloc(500),
        contentDisposition: 'inline',
      }),
    ).toBe(false);
    expect(
      isIngestibleEmailAttachment({
        filename: 'po-scan.jpg',
        contentType: 'image/jpeg',
        content: Buffer.alloc(20_000),
        contentDisposition: 'attachment',
      }),
    ).toBe(true);
  });

  it('pickIngestibleEmailAttachments drops non-ingestible parts', () => {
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
});