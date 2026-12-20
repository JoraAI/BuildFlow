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