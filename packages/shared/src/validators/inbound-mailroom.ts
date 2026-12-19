import { z } from 'zod';

export const mailroomLaneSchema = z.enum(['OPEN', 'PACKAGING', 'DISPATCHED']);
export type MailroomLane = z.infer<typeof mailroomLaneSchema>;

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

export const patchMailroomLaneSchema = z.object({
  salesOrderLineIds: z.array(z.string().uuid()).min(1),
  lane: z.enum(['OPEN', 'PACKAGING']),
});

export type PatchMailroomLaneInput = z.infer<typeof patchMailroomLaneSchema>;

export const externalInvoiceUploadSchema = z.object({
  salesOrderId: z.string().uuid(),
  inboundOrderMessageId: z.string().uuid().optional(),
  fileContent: z.string().min(1),
  filename: z.string().min(1).max(255),
  contentType: z.string().default('application/pdf'),
  /** @deprecated legacy ride staging — ignored for mailroom kanban dispatch */
  rideName: z.string().max(120).optional(),
  draftRunId: z.string().uuid().optional(),
});

export type ExternalInvoiceUploadInput = z.infer<typeof externalInvoiceUploadSchema>;

const dispatchMatchLineSchema = z.object({
  salesOrderLineId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  selected: z.boolean().optional().default(true),
});

export const confirmMailroomDispatchSchema = z.object({
  fleetVehicleId: z.string().uuid(),
  driverName: z.string().max(120).optional().nullable(),
  transportMode: z.enum(['OWN', 'THIRD_PARTY']).optional(),
  transporterName: z.string().max(120).optional().nullable(),
  matches: z.array(dispatchMatchLineSchema).min(1),
});

export type ConfirmMailroomDispatchInput = z.infer<typeof confirmMailroomDispatchSchema>;

export const directVehicleDispatchSchema = confirmMailroomDispatchSchema.extend({
  salesOrderId: z.string().uuid(),
});

export type DirectVehicleDispatchInput = z.infer<typeof directVehicleDispatchSchema>;

/** @deprecated Prefer mailroom-dispatch/:id/confirm */
export const applyExternalInvoiceSchema = confirmMailroomDispatchSchema;

export type ApplyExternalInvoiceInput = z.infer<typeof applyExternalInvoiceSchema>;

export const externalInvoiceDocumentIdParamsSchema = z.object({
  documentId: z.string().uuid(),
});