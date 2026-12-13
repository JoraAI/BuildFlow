# Enterprise dispatch UI copy (Vijaya Sales)

Clerk-facing labels in Sales → Dispatch & challans. Aligned with UX review (phone wizard, trips board, post-dispatch invoice).

## Dispatch sheet (single sheet; wizard-style sections)

1. **Lines** — Pick the Challan lines going on this Trip (partial qty allowed).
2. **Transport** — Choose how the goods will travel.
   - **Own lorry** — Our vehicle and driver; pick from fleet or enter plate.
   - **Hired transport** — Outside transporter; transporter name required.
3. **Reach & dispatch**
   - **Tentative reach** — When you expect the stop to complete (estimate; can change later).
   - **Dispatch date & time** — When the vehicle left (defaults to now).
   - **Confirm dispatch** / **Save draft trip**

## Trips board

| Section | Empty state |
|---------|-------------|
| Planned trips | No draft trips for this day. |
| On the road | No lorries out right now. Dispatched Trips show up here. |
| Closed trips | (Delivered/cancelled runs for the day) |
| Whole day | No Trips planned. Start from Ready to ship or save a draft. |

## Post-dispatch invoice

- **Title:** Trip dispatched. Create the invoice?
- **Body:** Challans ready (Own lorry / Hired transport). Tentative reach on each line when set.
- **Buttons:** Create invoice · Remind me later (challan history) · Skip for now · Plan another trip

## Schedule vs trips

- **Schedule** tab — Customer **promised** date on the sales order.
- **Trips** — Execution plan (vehicle, tentative reach).