import { z } from 'zod';

export const patchMailroomShipBySchema = z
  .object({
    salesOrderId: z.string().uuid().optional(),
    salesOrderLineId: z.string().uuid().optional(),
    shipBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .refine((v) => Boolean(v.salesOrderId) !== Boolean(v.salesOrderLineId), {
    message: 'Set exactly one of salesOrderId or salesOrderLineId',
  });

export type PatchMailroomShipByInput = z.infer<typeof patchMailroomShipBySchema>;

export const externalInvoiceUploadSchema = z.object({
  salesOrderId: z.string().uuid(),
  inboundOrderMessageId: z.string().uuid().optional(),
  fileContent: z.string().min(1),
  filename: z.string().min(1).max(255),
  contentType: z.string().default('application/pdf'),
  rideName: z.string().max(120).optional(),
  draftRunId: z.string().uuid().optional(),
});

export type ExternalInvoiceUploadInput = z.infer<typeof externalInvoiceUploadSchema>;

export const applyExternalInvoiceSchema = z.object({
  draftRunId: z.string().uuid().optional(),
  rideName: z.string().max(120).optional(),
  matches: z
    .array(
      z.object({
        salesOrderLineId: z.string().uuid(),
        quantity: z.coerce.number().positive(),
        selected: z.boolean().optional().default(true),
      }),
    )
    .min(1),
});

export type ApplyExternalInvoiceInput = z.infer<typeof applyExternalInvoiceSchema>;

export const externalInvoiceDocumentIdParamsSchema = z.object({
  documentId: z.string().uuid(),
});