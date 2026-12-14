import {
  aiExtractDeclaresNotPo,
  extractQualifiesAsPurchaseOrder,
  isPoInboundAttachment,
  purchaseOrderAcceptedAfterAi,
  textHintsPurchaseOrder,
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

  it('detects PO-like text hints', () => {
    expect(textHintsPurchaseOrder('Please supply 50 bags cement')).toBe(true);
    expect(textHintsPurchaseOrder('good morning')).toBe(false);
  });

  it('validates extracted PO shape', () => {
    expect(
      extractQualifiesAsPurchaseOrder({
        lines: [{ description: 'hi', quantity: 1 }],
      }),
    ).toBe(false);
    expect(
      extractQualifiesAsPurchaseOrder({
        externalPoNumber: 'PO-99',
        lines: [{ description: 'Cement 53 grade', quantity: 10 }],
      }),
    ).toBe(true);
    expect(
      extractQualifiesAsPurchaseOrder({
        lines: [
          { description: 'Cement', quantity: 10 },
          { description: 'Steel', quantity: 2 },
        ],
      }),
    ).toBe(true);
  });

  it('AI isPurchaseOrder is authoritative in hybrid gate', () => {
    expect(
      aiExtractDeclaresNotPo({
        isPurchaseOrder: false,
        lines: [{ description: 'Cement', quantity: 10 }],
      }),
    ).toBe(true);
    expect(
      purchaseOrderAcceptedAfterAi({
        isPurchaseOrder: true,
        lines: [{ description: 'OPC 53 bags', quantity: 50 }],
      }),
    ).toBe(true);
    expect(
      purchaseOrderAcceptedAfterAi({
        isPurchaseOrder: false,
        lines: [{ description: 'OPC 53 bags', quantity: 50 }],
      }),
    ).toBe(false);
    expect(
      purchaseOrderAcceptedAfterAi({
        isPurchaseOrder: true,
        lines: [],
      }),
    ).toBe(false);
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