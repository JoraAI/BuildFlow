/**
 * BuildFlow - Transaction engine validators (INVENTORY_HORIZONTAL_PLATFORM Phase 2).
 * Sales Order → Delivery Challan → Invoice; sales/purchase returns; credit/debit
 * notes; customer credit-limit policy. Company + STORE project scoped.
 */
import { z } from 'zod';

export const salesOrderStatusSchema = z.enum(['DRAFT', 'CONFIRMED', 'DELIVERED', 'INVOICED', 'CANCELLED']);
export const deliveryChallanStatusSchema = z.enum(['DRAFT', 'DISPATCHED', 'DELIVERED', 'CANCELLED']);
export const returnKindSchema = z.enum(['GOOD', 'DAMAGED']);
export const creditLimitPolicySchema = z.enum(['ALLOW', 'WARN', 'BLOCK']);

export const salesOrderLineSchema = z.object({
  resourceId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  unit: z.string().min(1).max(20),
  rate: z.coerce.number().nonnegative(),
  gstRate: z.coerce.number().min(0).max(100).optional(),
});

export const createSalesOrderSchema = z.object({
  customerId: z.string().uuid().optional(),
  customerName: z.string().min(1).max(200),
  orderDate: z.coerce.date(),
  expectedDelivery: z.coerce.date().optional(),
  locationId: z.string().uuid().optional(),
  notes: z.string().max(2000).optional(),
  lines: z.array(salesOrderLineSchema).min(1),
  /** Enterprise IM: link DRAFT SO to PO inbox (QUOTE/MANUAL channel) until Sales confirm. */
  linkPoInbox: z.boolean().optional(),
});
export type CreateSalesOrderInput = z.infer<typeof createSalesOrderSchema>;

export const salesOrderActionSchema = z.object({
  action: z.enum(['confirm', 'cancel']),
  /**
   * Cancel of a scheduled order that holds an advance: true = the advance was
   * handed back to the customer; false = the advance is kept (non-refundable).
   * Required by the server only when an advance exists.
   */
  advanceRefunded: z.boolean().optional(),
  /** How the refund was paid out (only used when advanceRefunded is true). */
  refundMethod: z.enum(['CASH', 'UPI', 'BANK']).optional(),
});

const dateOnlyString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Invalid date');

/**
 * Checkout with "delivery later": records a CONFIRMED sales order + invoice for a
 * future (or same-day) delivery. Stock is NOT deducted until delivery.
 */
export const createScheduledSaleSchema = z
  .object({
    lines: z
      .array(
        z.object({
          resourceId: z.string().uuid(),
          quantity: z.coerce.number().positive(),
          unit: z.string().min(1).max(20).optional(),
          unitPrice: z.coerce.number().nonnegative().optional(),
        }),
      )
      .min(1),
    customerId: z.string().uuid().optional(),
    customerName: z.string().max(200).optional(),
    customerPhone: z.string().max(20).optional(),
    customerAddress: z.string().max(500).optional(),
    notes: z.string().max(2000).optional(),
    taxMode: z.enum(['GST', 'NON_GST']).optional(),
    cgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
    sgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
    /** YYYY-MM-DD, today (IST) or later. Validated again server-side. */
    deliveryDate: dateOnlyString,
    advanceAmount: z.coerce.number().nonnegative().optional(),
    advanceMethod: z.enum(['CASH', 'UPI', 'BANK']).optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.customerId && !val.customerName?.trim() && !val.customerPhone?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['customerName'],
        message: 'Customer name or phone is required for a scheduled delivery',
      });
    }
  });
export type CreateScheduledSaleInput = z.infer<typeof createScheduledSaleSchema>;

export const rescheduleSalesOrderSchema = z.object({ deliveryDate: dateOnlyString });
export type RescheduleSalesOrderInput = z.infer<typeof rescheduleSalesOrderSchema>;

export const salesOrderScheduleQuerySchema = z.object({
  from: dateOnlyString,
  to: dateOnlyString,
});

export const createDeliveryChallanSchema = z.object({
  salesOrderId: z.string().uuid(),
  locationId: z.string().uuid().optional(),
  notes: z.string().max(2000).optional(),
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.3): one batch code for the whole
  // challan (lite) - applied to every DC line → copied to each OUT movement.
  batchCode: z.string().max(50).optional(),
  // Optional: restrict to a subset of SO lines (defaults to all undelivered).
  lines: z
    .array(z.object({ salesOrderLineId: z.string().uuid(), quantity: z.coerce.number().positive(),
      // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.3): optional batch / lot code (lite).
      batchCode: z.string().max(50).optional() }))
    .optional(),
});
export type CreateDeliveryChallanInput = z.infer<typeof createDeliveryChallanSchema>;

export const deliveryRunStatusSchema = z.enum(['DRAFT', 'DISPATCHED', 'DELIVERED', 'CANCELLED']);

export const transportModeSchema = z.enum(['OWN', 'THIRD_PARTY']);

export const deliveryRunVehicleInputSchema = z.object({
  code: z.string().min(1).max(20),
  label: z.string().min(1).max(100),
  driverName: z.string().max(100).nullable().optional(),
  fleetVehicleId: z.string().uuid().optional(),
  transportMode: transportModeSchema.optional(),
  transporterName: z.string().max(120).nullable().optional(),
  plannedDepartAt: z.coerce.date().optional(),
  plannedReturnAt: z.coerce.date().optional(),
});

export const deliveryRunLineInputSchema = z.object({
  salesOrderLineId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  vehicleCode: z.string().min(1).max(20),
  batchCode: z.string().max(50).nullable().optional(),
  tentativeDeliveryAt: z.coerce.date().optional(),
});

function refineSingleVehicleRide(
  data: { vehicles: Array<{ code: string }>; lines: Array<{ vehicleCode: string }> },
  ctx: z.RefinementCtx,
) {
  if (data.vehicles.length !== 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Exactly one lorry per ride',
      path: ['vehicles'],
    });
    return;
  }
  const code = data.vehicles[0]!.code;
  data.lines.forEach((line, i) => {
    if (line.vehicleCode !== code) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'All lines must use the ride lorry',
        path: ['lines', i, 'vehicleCode'],
      });
    }
  });
}

const deliveryRunBodySchema = z.object({
  runDate: z.coerce.date().optional(),
  notes: z.string().max(2000).optional(),
  vehicles: z.array(deliveryRunVehicleInputSchema).length(1),
  lines: z.array(deliveryRunLineInputSchema).min(1),
});

export const createDeliveryRunSchema = deliveryRunBodySchema
  .extend({
    rideName: z.string().trim().min(1, 'Ride name is required').max(80),
  })
  .superRefine(refineSingleVehicleRide);
export type CreateDeliveryRunInput = z.infer<typeof createDeliveryRunSchema>;

/** Draft line edits — ride name is immutable after create. */
export const updateDeliveryRunSchema = deliveryRunBodySchema.superRefine(refineSingleVehicleRide);
export type UpdateDeliveryRunInput = z.infer<typeof updateDeliveryRunSchema>;

export const dispatchDeliveryRunSchema = z.object({
  locationId: z.string().uuid().optional(),
  dispatchedAt: z.coerce.date().optional(),
});
export type DispatchDeliveryRunInput = z.infer<typeof dispatchDeliveryRunSchema>;

export const listDeliveryRunsQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: deliveryRunStatusSchema.optional(),
});
export type ListDeliveryRunsQuery = z.infer<typeof listDeliveryRunsQuerySchema>;

export const patchDeliveryRunTransportSchema = z.object({
  driverName: z.string().max(100).nullable().optional(),
  fleetVehicleId: z.string().uuid().optional(),
  label: z.string().min(1).max(100).optional(),
  transportMode: transportModeSchema.optional(),
  transporterName: z.string().max(120).nullable().optional(),
  plannedDepartAt: z.coerce.date().optional(),
});
export type PatchDeliveryRunTransportInput = z.infer<typeof patchDeliveryRunTransportSchema>;

export const deliveryRunConflictsQuerySchema = z.object({
  fleetVehicleId: z.string().uuid(),
  from: z.coerce.date(),
  to: z.coerce.date(),
  excludeRunId: z.string().uuid().optional(),
});
export type DeliveryRunConflictsQuery = z.infer<typeof deliveryRunConflictsQuerySchema>;

export const updateChallanTentativeDeliverySchema = z.object({
  tentativeDeliveryAt: z.coerce.date().nullable(),
});
export type UpdateChallanTentativeDeliveryInput = z.infer<typeof updateChallanTentativeDeliverySchema>;

export const recordChallanReturnSchema = z.object({
  lines: z
    .array(
      z.object({
        resourceId: z.string().uuid(),
        quantity: z.coerce.number().positive(),
        reason: z.string().max(500).optional(),
        returnKind: returnKindSchema.default('GOOD'),
      }),
    )
    .min(1),
  locationId: z.string().uuid().optional(),
});
export type RecordChallanReturnInput = z.infer<typeof recordChallanReturnSchema>;

export const createInvoiceFromChallanSchema = z.object({
  invoiceNumber: z.string().max(50).optional(),
  dueDate: z.coerce.date().optional(),
  gstRate: z.coerce.number().min(0).max(100).optional(),
  taxMode: z.enum(['GST', 'NON_GST']).optional(),
  cgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
  sgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
  notes: z.string().max(2000).optional(),
});
export type CreateInvoiceFromChallanInput = z.infer<typeof createInvoiceFromChallanSchema>;

export const createInvoiceFromSalesOrderSchema = z.object({
  // Route also accepts /sales-orders/:id/invoice with the id in the URL params.
  salesOrderId: z.string().uuid().optional(),
  deliveryChallanId: z.string().uuid().optional(),
  invoiceNumber: z.string().max(50).optional(),
  dueDate: z.coerce.date().optional(),
  gstRate: z.coerce.number().min(0).max(100).optional(),
  /** Default GST; Non-GST uses Bill of Supply series. */
  taxMode: z.enum(['GST', 'NON_GST']).optional(),
  cgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
  sgstRate: z.coerce.number().min(0).max(28).optional().nullable(),
  notes: z.string().max(2000).optional(),
});
export type CreateInvoiceFromSalesOrderInput = z.infer<typeof createInvoiceFromSalesOrderSchema>;

export const salesReturnLineSchema = z.object({
  invoiceLineItemId: z.string().uuid().optional(),
  resourceId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  unit: z.string().min(1).max(20),
  rate: z.coerce.number().nonnegative(),
  gstRate: z.coerce.number().min(0).max(100).optional(),
  returnKind: returnKindSchema.default('GOOD'),
});

export const createSalesReturnSchema = z.object({
  invoiceId: z.string().uuid(),
  returnDate: z.coerce.date(),
  reason: z.string().max(2000).optional(),
  targetLocationId: z.string().uuid().optional(),
  status: z.enum(['DRAFT', 'PENDING_APPROVAL', 'ISSUED']).optional(),
  lines: z.array(salesReturnLineSchema).min(1),
});
export type CreateSalesReturnInput = z.infer<typeof createSalesReturnSchema>;

export const validateReturnScanSchema = z.object({
  barcode: z.string().min(1).max(100),
  invoiceId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
});
export type ValidateReturnScanInput = z.infer<typeof validateReturnScanSchema>;

export const approveSalesReturnSchema = z.object({
  targetLocationId: z.string().uuid().optional(),
  notes: z.string().max(2000).optional(),
});
export type ApproveSalesReturnInput = z.infer<typeof approveSalesReturnSchema>;

export const purchaseReturnLineSchema = z.object({
  goodsReceiptLineId: z.string().uuid().optional(),
  resourceId: z.string().uuid(),
  quantity: z.coerce.number().positive(),
  unit: z.string().min(1).max(20),
  rate: z.coerce.number().nonnegative(),
  gstRate: z.coerce.number().min(0).max(100).optional(),
});

export const createPurchaseReturnSchema = z.object({
  billId: z.string().uuid().optional(),
  grnId: z.string().uuid().optional(),
  returnDate: z.coerce.date(),
  reason: z.string().max(2000).optional(),
  lines: z.array(purchaseReturnLineSchema).min(1),
});
export type CreatePurchaseReturnInput = z.infer<typeof createPurchaseReturnSchema>;
