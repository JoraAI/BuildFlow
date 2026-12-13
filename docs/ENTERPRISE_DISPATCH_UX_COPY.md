# Enterprise dispatch UI copy (Vijaya Sales)

Clerk-facing labels in Sales → Dispatch & challans. Ride-first dispatch (one lorry per ride).

## Plan ride sheet

1. **Add to ride** — New ride or append to a **draft ride** for today.
2. **Lorry for this ride** — Pick from fleet master; vehicle is tagged to this ride.
   - **Driver for this ride** — Editable per ride (may differ from fleet default driver).
   - **Own lorry** / **Hired transport** — Transporter name required when hired.
3. **Lines** — Open order lines (partial qty allowed); tentative reach per line optional.
4. **Start ride** / **Save draft ride** — Start moves stock and creates challans.

## Ride board

| Section | Empty state |
|---------|-------------|
| Planned rides | No draft rides for this day. |
| On the road | No lorries out right now. Started rides show up here. |
| Closed rides | Delivered/cancelled rides for the day |
| Whole day | No rides planned. Start from Ready to ship or save a draft. |

## Post-start invoice

- **Title:** Ride started. Create the invoice?
- **Body:** Challans ready (Own lorry / Hired transport). Tentative reach on each line when set.
- **Buttons:** Create invoice · Remind me later (challan history) · Skip for now · Plan another ride

## Schedule vs rides

- **Schedule** tab — Customer **promised** date on the sales order.
- **Rides** — Execution (lorry, driver for this ride, tentative reach). One lorry per ride.

## Retired paths

- Standalone **New delivery challan** modal no longer moves stock — use **Plan ride**.