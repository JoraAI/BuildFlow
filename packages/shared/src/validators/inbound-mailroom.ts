import { z } from 'zod';
import { MAILROOM_PARTIAL_REASON_CATEGORIES } from '../mailroom/partial-dispatch';

export const mailroomLaneSchema = z.enum(['OPEN', 'PACKAGING', 'DISPATCHED', 'PARTIAL_DISPATCHED']);
export type MailroomLane = z.infer<typeof mailroomLaneSchema>;

export const mailroomPartialReasonSchema = z.enum(MAILROOM_PARTIAL_REASON_CATEGORIES);

export const mailroomLinePartialReasonInputSchema = z.object({
  salesOrderLineId: z.string().uuid(),
  reasonCategory: mailroomPartialReasonSchema,
  explanation: z.string().trim().min(1).max(4000),
  expectedResolutionAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  assignedTo: z.string().max(120).optional().nullable(),
});

export type MailroomLinePartialReasonInput = z.infer<typeof mailroomLinePartialReasonInputSchema>;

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
  lane: mailroomLaneSchema,
  /** One operation-level reason applies to every selected line left outstanding. */
  partialReason: z.object({
    reasonCategory: mailroomPartialReasonSchema,
    explanation: z.string().trim().min(1).max(4000),
    expectedResolutionAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    assignedTo: z.string().max(120).optional().nullable(),
  }).optional(),
  /** @deprecated Legacy clients may still send one reason per line. */
  partialReasons: z.array(mailroomLinePartialReasonInputSchema).optional(),
});

export type PatchMailroomLaneInput = z.infer<typeof patchMailroomLaneSchema>;

export const patchMailroomPartialReasonSchema = z.object({
  salesOrderLineId: z.string().uuid(),
  reasonCategory: mailroomPartialReasonSchema,
  explanation: z.string().trim().min(1).max(4000),
  expectedResolutionAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
  assignedTo: z.string().max(120).optional().nullable(),
});

export type PatchMailroomPartialReasonInput = z.infer<typeof patchMailroomPartialReasonSchema>;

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
  /** One operation-level reason/note applies to every line left outstanding by this dispatch. */
  partialReason: z
    .object({
      reasonCategory: mailroomPartialReasonSchema,
      explanation: z.string().trim().min(1).max(4000),
      expectedResolutionAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
      assignedTo: z.string().max(120).optional().nullable(),
    })
    .optional(),
  /** @deprecated Legacy clients may still send per-line reasons. */
  partialReasons: z.array(mailroomLinePartialReasonInputSchema).optional(),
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

/** Express sends repeated `customers=` as string[]; mobile may send comma-separated string. */
export const mailroomBoardCustomersQuery = z.preprocess(
  (val) => {
    if (val === undefined || val === null || val === '') return undefined;
    if (Array.isArray(val)) {
      return val.map((s) => String(s).trim()).filter(Boolean);
    }
    if (typeof val === 'string') {
      return val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return val;
  },
  z.array(z.string().min(1)).optional(),
);

export const mailroomBoardFilterSchema = z.object({
  q: z.string().max(200).optional(),
  receivedFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  receivedTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  customers: mailroomBoardCustomersQuery,
  channel: z
    .enum(['EMAIL', 'WHATSAPP', 'UPLOAD', 'QUOTE', 'MANUAL', 'CHECKOUT', 'ALL'])
    .optional(),
  reasonCategory: mailroomPartialReasonSchema.optional(),
  delayedOnly: z.coerce.boolean().optional(),
  partialAgingOnly: z.coerce.boolean().optional(),
  dueSoonOnly: z.coerce.boolean().optional(),
  overdueOnly: z.coerce.boolean().optional(),
  shipByFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  shipByTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  stage: z
    .enum(['po', 'to_be_dispatched', 'packing', 'dispatched', 'partial_dispatched'])
    .optional(),
});

export type MailroomBoardFilterInput = z.infer<typeof mailroomBoardFilterSchema>;

/** Optional cursor pagination for GET mailroom-board (default loads all pages server-side). */
export const mailroomBoardPaginationSchema = z.object({
  singlePage: z.coerce.boolean().optional(),
  acceptedLimit: z.coerce.number().int().min(1).max(500).optional(),
  incomingLimit: z.coerce.number().int().min(1).max(200).optional(),
  acceptedCursor: z.string().max(80).optional(),
  incomingCursor: z.string().max(80).optional(),
  /** Skip lane repair (faster refetch after PATCH / optimistic UI). */
  skipRepair: z.coerce.boolean().optional(),
  /** Force lane repair even inside cooldown (manual heal). */
  repairBoard: z.coerce.boolean().optional(),
});

export const mailroomBoardQuerySchema = mailroomBoardFilterSchema.merge(mailroomBoardPaginationSchema);

export type MailroomBoardPaginationInput = z.infer<typeof mailroomBoardPaginationSchema>;
export type MailroomBoardQueryInput = z.infer<typeof mailroomBoardQuerySchema>;

export const mailroomDispatchReconciliationQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export type MailroomDispatchReconciliationQuery = z.infer<typeof mailroomDispatchReconciliationQuerySchema>;