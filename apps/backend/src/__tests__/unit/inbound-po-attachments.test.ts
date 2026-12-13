import { isPoInboundAttachment } from '../../services/inbound-po-routing';

describe('PO inbound attachment gate', () => {
  it('accepts PDF, excel, and document-sized images', () => {
    expect(
      isPoInboundAttachment({
        filename: 'po.pdf',
        contentType: 'application/pdf',
        size: 100,
      }),
    ).toBe(true);
    expect(
      isPoInboundAttachment({
        filename: 'scan.jpg',
        contentType: 'image/jpeg',
        size: 12_000,
      }),
    ).toBe(true);
  });

  it('rejects generic attachments and tiny images', () => {
    expect(
      isPoInboundAttachment({
        filename: 'readme.txt',
        contentType: 'text/plain',
        size: 500,
        contentDisposition: 'attachment',
      }),
    ).toBe(false);
    expect(
      isPoInboundAttachment({
        filename: 'logo.png',
        contentType: 'image/png',
        size: 500,
        contentDisposition: 'inline',
      }),
    ).toBe(false);
  });

});