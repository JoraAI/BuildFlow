import {
  isPoInboundAttachment,
  poAttachmentFingerprint,
  poFingerprintExternalId,
} from '../../services/inbound-po-routing';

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

  it('fingerprints file bytes for cross-channel dedupe', () => {
    const att = {
      filename: 'po.pdf',
      contentType: 'application/pdf',
      base64: Buffer.from('same-bytes').toString('base64'),
    };
    const fp = poAttachmentFingerprint([att]);
    expect(fp).toBeTruthy();
    expect(poFingerprintExternalId(fp!)).toBe(`po-fp:${fp}`);
    expect(poAttachmentFingerprint([att])).toBe(fp);
  });
});