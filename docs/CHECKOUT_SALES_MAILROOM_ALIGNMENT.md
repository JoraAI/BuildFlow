# Checkout sales → PO mailroom (Enterprise IM)

Enterprise IM counter checkout **does not** post stock OUT at confirm. It creates:

1. A **CONFIRMED** sales order with lines in mailroom lane **OPEN** (board column *To be dispatched*).
2. A **DRAFT** sales invoice linked to that SO (`stockMovementId` null until dispatch).

SaaS / non–Enterprise IM builds keep **`POST …/procurement/stock/issue`**: immediate OUT, draft invoice, and an **INVOICED** mirrored SO via `linkSalesOrderForStockIssueInvoice`.

## API

| Surface | Route | Role |
|--------|--------|------|
| Enterprise checkout | `POST /api/projects/:id/procurement/stock/checkout-mailroom` | `OWNER`, `INVENTORY_MANAGER` |
| SaaS checkout | `POST /api/projects/:id/procurement/stock/issue` | `stock.manage` |

Request body: same as `issueStockSchema` (multi-line cart, customer, tax mode). Server does **not** check or change on-hand at confirm (temporary product choice; dispatch may short-ship per mailroom rules). No stock movements at confirm.

Response: `{ salesOrderId, soNumber, draftInvoiceId }`.

SO notes include marker `CHECKOUT_MAILROOM` (see `@buildflow/shared`).

## Mailroom board

`getMailroomBoard` merges CONFIRMED checkout SOs into the same columns as accepted inbound POs. Cards use `channel: 'CHECKOUT'`, `inboundId: null`.

Lane moves, packing price checks, partial dispatch, and vehicle dispatch reuse existing mailroom services (`patchMailroomLane`, `directVehicleDispatch`, `confirmMailroomDispatch`).

## Dispatch → billing

On delivery-run dispatch, `attachCheckoutMailroomInvoiceMovements` sets `invoice.stockMovementId` from the first OUT movement on the delivery challan for that SO. Send / record payment on the invoice stays manual (or after dispatch per ops).

## Mobile

When `isEnterpriseImSurface()`:

- Checkout submit → `useConfirmCheckoutMailroomSale`.
- Primary CTA: **Confirm for dispatch**; success navigates to `/inventory/mailroom?stage=to_be_dispatched`.
- No stock balance buffer or auto-open invoice detail.

Otherwise: unchanged `useIssueStock` flow.

## Tests

- `checkout-mailroom.integration.test.ts` — confirm, board card, pack, direct dispatch, stock OUT once, invoice movement link.
- SaaS regression: `inventory-product.test.ts`, `kirana-batch-expiry.test.ts` (issue path unchanged).