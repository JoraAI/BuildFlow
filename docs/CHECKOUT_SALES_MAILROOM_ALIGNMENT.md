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

On each board load, idempotent repair runs for **quote/manual** (`repairInternalPoMailroomQueue`), **WhatsApp/email/upload** accepts (`repairAcceptedCustomerPoMailroomLanes`), and **checkout** queue SOs (`repairCheckoutMailroomLanes`). Remaining qty on cards falls back to ordered − delivered when open-shipment rows are missing (multi-project / scoping safe).

**Stage transitions** (all channels after accept or checkout confirm):

| UI stage | DB `mailroom_lane` | Next UI stages |
|----------|-------------------|----------------|
| PO (incoming) | — | *To be dispatched* via inbox **accept** (drag opens review) |
| To be dispatched | `OPEN` | Packing (`PATCH` lane) |
| Packing | `PACKAGING` | Dispatched / Partial dispatched (dispatch modals) |
| Partial dispatched | `PARTIAL_DISPATCHED` | Packing, Dispatched |

Shared rules: `packages/shared/src/mailroom/transitions.ts`; API enforces via `assertMailroomLaneTransition`.

Lane moves, packing price checks, partial dispatch, and vehicle dispatch reuse existing mailroom services (`patchMailroomLane`, `directVehicleDispatch`, `confirmMailroomDispatch`).

## Dispatch → billing

On delivery-run dispatch, `attachCheckoutMailroomInvoiceMovements` sets `invoice.stockMovementId` from the first OUT movement on the delivery challan for that SO, then `syncMailroomQueueInvoiceToDispatch` shrinks each invoice line to cumulative **shipped** qty, recomputes tax/total, and sets **`paidAmount` = total** (partial dispatch → partial paid; full ship → **PAID**). Same marker applies to checkout, quote, and manual mailroom-queue draft invoices.

## Mobile

When `isEnterpriseImSurface()`:

- Checkout submit → `useConfirmCheckoutMailroomSale`.
- Primary CTA: **Confirm for dispatch**; success navigates to `/inventory/mailroom?stage=to_be_dispatched`.
- No stock balance buffer or auto-open invoice detail.

Otherwise: unchanged `useIssueStock` flow.

## Quotes and manual sales orders

Enterprise IM also queues **accepted quotes** and **new sales orders** (with `linkPoInbox: true` from mobile) through PO inbox while the SO stays **DRAFT**:

1. `InboundOrderMessage` channel **`QUOTE`** or **`MANUAL`**, status **`NEEDS_REVIEW`**, lines pre-mapped from the SO.
2. **Confirm order** (Sales) or **accept** in PO inbox → **`ACCEPTED`** inbound, **CONFIRMED** SO, **OPEN** mailroom lanes, **draft invoice** (same `CHECKOUT_MAILROOM` invoice marker for dispatch billing), **no stock OUT**.

Mailroom cards appear via accepted inbound rows (not the checkout notes merge).

## Tests

- `checkout-mailroom.integration.test.ts` — confirm, board card, pack, direct dispatch, stock OUT once, invoice movement link.
- `quote-manual-po-mailroom.integration.test.ts` — quote convert + manual SO inbox link, Sales confirm → board + draft invoice.
- SaaS regression: `inventory-product.test.ts`, `kirana-batch-expiry.test.ts` (issue path unchanged).