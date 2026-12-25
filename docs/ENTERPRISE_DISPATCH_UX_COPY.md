# Enterprise dispatch UI copy (Vijaya Sales)

Clerk-facing labels for PO mailroom kanban and vehicle dispatch (no ride board).

## PO mailroom + PO inbox

**Two paths:**

1. **PO inbox** — map catalog lines and **Confirm as sales order**.
2. **PO mailroom** (`/inventory/mailroom`) — kanban columns:
   - **Incoming POs** — not yet confirmed (same as PO inbox); drag to **Open POs** (or tap) to open catalog check modal
   - **Open POs** — confirmed sales orders
   - **Yet to dispatch** — packaging / ready (manual drag or auto after **3 idle days** in Open)
   - **Dispatched** — proof approved; stock OUT on approve

Confirm in mailroom or inbox keeps both views in sync. Drag **whole PO** or **line** between Open and Yet to dispatch. Drop on **Dispatched** to open **Confirm dispatch**: upload invoice/packing proof → verify quantities → **select vehicle** → approve (immediate stock OUT). Reject proof → lines stay in Yet to dispatch.

## Sales → Deliveries (enterprise IM)

- **Ready to ship** — select lines from one sales order → **Dispatch** → pick vehicle → stock OUT.
- **Ride board** removed on enterprise IM.
- **Challan history** unchanged.

## Schedule vs dispatch

- **Schedule** — customer promised date on the sales order.
- **Dispatch** — vehicle + proof on the mailroom board or Ready to ship.

## Retired (enterprise IM)

- Draft **ride** staging cards on the mailroom board.
- **Add to ride** / **Start ride** clerk flow (SaaS inventory still uses rides).

## Mailroom remediation validation (phases 7–8)

Run after landing remediation on `enterprise/im-sreevijayasales` (local uncommitted work until you authorize commit/push).

### Automated (phase 7)

From repo root: `@buildflow/shared` build; backend `mailroom-board` + `mailroom-dispatch-reconciliation` + `delivery-run.*` Jest; mobile `mailroom-mobile-stage-focus` + dock tests; `EXPO_PUBLIC_ENTERPRISE_IM=1` mobile typecheck.

### Integration (phase 8)

`apps/backend`: `pnpm test src/__tests__/integration/mailroom-board.integration.test.ts` (needs `buildflow_test` on IM migrations). Exercises accept → packing lane → partial **direct dispatch** → **Outstanding items** summary (only lines with remaining qty) → dispatch vs stock report → reject idempotency.

### Manual clerk checks (production / `use-env im-sreevijayasales`)

1. **Partial dispatch** — two-line PO: ship one line partially; PO on **Outstanding items** lists only lines that still have balance; fully shipped lines do not appear on that summary card.
2. **Board scale** — many accepted POs: board loads without silent 200/50 caps; truncation banner only if safety caps hit.
3. **Dispatch vs stock** — filter bar **Dispatch vs stock (30d)** shows shortfall when dispatch qty exceeds stock OUT (expected when warehouse is short; PO `deliveredQty` still reflects clerk-confirmed qty).
4. **Proof reject** — reject dispatch proof; lines remain in **Yet to dispatch**.
5. **Compact mobile** — after lane move or dispatch, stage filter follows destination stage (packing / outstanding / dispatched).