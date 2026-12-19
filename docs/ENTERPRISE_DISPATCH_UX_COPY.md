# Enterprise dispatch UI copy (Vijaya Sales)

Clerk-facing labels in Sales → Dispatch & challans. Two-phase ride dispatch (plan lines, then execute on the board).

## PO mailroom board (Home) + PO inbox (intake)

**Two paths:**

1. **PO inbox** — list, upload, review modal: map catalog lines and **Confirm as sales order** (unchanged).
2. **PO mailroom** (Store nav, default landing) — after confirm, plan fulfillment: drag a **whole PO** or a **single line** onto **New ride** or an **existing draft** card (web), or tap **Move to dispatch** / **Plan line** (native target picker) → **Plan dispatch** sheet.

- Staging is **draft rides** only — same **Add to ride** / **Plan dispatch** sheet as Sales.
- **Upload invoice** (where exposed) proposes line matches; apply adds qty to a draft ride only.
- Stock still moves only when the clerk taps **Start ride** on the ride board (unchanged).

## Add to ride sheet

1. **Select ride** — **New ride** (enter a **ride name** once) or pick an existing **draft** by name across sales orders (name cannot be changed later).
2. **Ride date** and **planned departure** — Prefilled when picking an existing draft; saving from a later sales order updates the draft schedule.
3. **Lines** — Open order lines (partial qty); tentative reach per line optional.
4. **Add to ride** — Saves the draft only. No lorry assignment and no stock move here.

## Ride board

- Draft detail shows lines **grouped by customer, then sales order**.
- **Lorry and driver** — Fleet picker, driver, hired transport, warehouse, planned departure (assign here before start).
- **Start ride** — Confirmation dialog, then stock out and challans. Tap a **fleet registration chip** (not only the free-text lorry field). If start fails, a toast shows the server reason (e.g. insufficient stock, qty over remaining, lorry not assigned).
- **Add lines** — Reopens the add sheet for that draft.
- **On the road** — **Deliver** per challan or **Deliver all**; optional **Invoice** on challan rows.

| Section | Empty state |
|---------|-------------|
| Planned rides | No draft rides for this day. |
| On the road | No lorries out right now. Started rides show up here. |
| Closed rides | Delivered/cancelled rides for the day |
| Whole day | No rides planned. Add lines from Ready to ship or New ride, then start the ride here. |

## Post-start invoice

- **Title:** Ride started. Create the invoice?
- **Body:** Challans ready (Own lorry / Hired transport). Tentative reach on each line when set.
- **Buttons:** Create invoice · Remind me later (challan history) · Skip for now · Plan another ride

## Schedule vs rides

- **Schedule** tab — Customer **promised** date on the sales order.
- **Rides** — Execution (lorry, driver for this ride, tentative reach). One lorry per ride.

## Retired paths

- Standalone **New delivery challan** modal no longer moves stock — use **Plan ride**.