# Enterprise IM — Sree Vijaya Sales

Long-lived branch: `enterprise/im-sreevijayasales`.

## Rules

- **Never merge this branch into `main`.** SaaS BuildFlow stays on `main`.
- Feature work: branch off `enterprise/im-sreevijayasales`, open PRs back into it.
- SaaS bugfixes that this customer still needs: land on `main` first, then cherry-pick here if relevant.
- Do not merge whole `main` into this branch once the schema or product cut diverge.

## Scope

- Inventory Management (IM) only for **Sree Vijaya Sales** as a **super-distributor** (`WHOLESALER` + `DISTRIBUTION` profile).
- Construction ERP is **removed** on this branch (routes, screens, Prisma models).
- Buyer-app / invites remain manufacturer-gated for now (wholesaler/distributor invite pass later).
- Hide manufacturer **Production** tab; retailer-only kirana overlays stay gated off for WHOLESALER.
- No Dist/Cust dual prices, price lists, or B2B trade-discount settings — single sell price.
- Inventory plan seat cap lifted (`maxUsers: null` / Unlimited).
- **Incoming customer POs** (WhatsApp linked-device + email IMAP + upload) → LLM extract → catalog match → **Sales Order DRAFT** → human confirm → `CONFIRMED`. Never auto-confirmed. Setup guide: [INBOUND_CUSTOMER_POS.md](./INBOUND_CUSTOMER_POS.md).
- Naming: staff B2B API is `/api/inventory/b2b` only; mobile uses `b2b-buyer.queries` + `useInventoryVertical`.
- A future enterprise ERP customer uses a **different** branch (e.g. `enterprise/erp-<customer>`), created from `main`, not from this branch.
- **Migration history on this branch is IM-only** (baseline + later IM-only migrations). Do **not** cherry-pick `apps/backend/prisma/migrations/*` folders from `main`.
- **Dispatch** is **two-phase**: **Add to ride** (lines + schedule on draft only) then **Ride board** (lorry, confirm **Start ride**, deliver challans). See [ENTERPRISE_DISPATCH_UX_COPY.md](./ENTERPRISE_DISPATCH_UX_COPY.md).
- **Fulfillment cleanup (ops):** `pnpm db:clean-enterprise-fulfillment --name "Sree Vijaya Sales" --draft-only` removes draft rides/challans and logs orphan draft challans (no `delivery_run_id`). Does not delete confirmed sales orders or posted invoices.

## Demo login (enterprise Neon)

```bash
cd apps/backend && pnpm db:seed-sreevijaya
```

Re-run is safe: if the owner already exists, the seed still creates **Main Store / godowns** (if missing), upserts the **catalog JSON** (`prisma/data/sree-vijaya-catalog.json`, ~1129 SKUs from the Astral price list), and applies **opening stock** wherever on-hand is still zero. To wipe transactions and replace the item master: `pnpm db:reset-sreevijaya-inventory --name "Sree Vijaya Sales" --yes`.

| Field | Value |
|-------|--------|
| Phone | `9900000020` / `+919900000020` |
| OTP | `111111` (must be on Render `OTP_TEST_PHONES`) |
| Email | `owner@sreevijayasales.com` |
| Password | `Test@1234` (optional; login is OTP) |

## ERP vs IM cut list

### Keep (API)

`auth`, `health`, `platform`, `payment` (webhooks), `project` (default store project), `resource`, `party`, `company-unit`, `inventory-*`, `warehouse`, `transaction`, `reorder`, `cash-book`, `ice-cream`, `auditor`, `invoice`, `bill`, `procurement`, `pdf-report` (IM invoice/bill PDFs), `chatbot`, `notification`, `settings`, `i18n`, `accounting-export` (if used by IM), `inventory-traceability`.

### Drop (API)

`task`, `boq`, `rate-analysis`, `estimate`, `daily-report`, `change-order`, `subcontract*`, `portal*`, `proposal`, `petty-cash`, `punch-list`, `rfi-submittal`, `drawing`, `labour`, construction `analytics` / `financial-report` (construction dashboards).

### Keep (mobile)

`app/inventory/**`, `app/(auth)/**`, `app/(public)/**`, `app/platform/**`, portal/buyer only if still needed for B2B.

### Drop (mobile)

`app/(app)/**` construction shell (dashboard, projects, estimation, planning, proposals, reports, accounting, etc.).

### Drop (Prisma models)

`WBSItem`, `Task*`, `BOQ*`, `Estimate*`, `RateAnalysis*`, `RateRegion`, `RegionalMaterialRate`, `ProjectMaterialRate`, `MaterialPriceHistory`, `DailyReport*`, `MaterialUsage`, `BoqMeasurement`, `Attendance`, `ChangeOrder*`, `Subcontract*`, `Subcontractor*`, `Drawing*`, `PunchItem`, `RFI`, `Submittal`, `Proposal`, `PettyCashEntry`, `ClientPortalAccess`.

## Local env profile

```bash
./scripts/use-env.sh im-sreevijayasales
# Windows PowerShell: .\scripts\use-env.ps1 im-sreevijayasales
```

Profile folder (outside git, shared with Windows):  
`C:\Users\vlaks\secrets\buildflow\im-sreevijayasales\`  
(WSL: `~/secrets/buildflow` → `/mnt/c/Users/vlaks/secrets/buildflow`)

See [scripts/ENV_PROFILES.md](../scripts/ENV_PROFILES.md). SaaS: `./scripts/use-env.sh saas`.

## Infra

Separate from SaaS — do not reuse `main` Neon / host secrets:

| Item | Value |
|------|--------|
| Neon host | `ep-wandering-mountain-bidkkiq6…` (profile `im-sreevijayasales`) |
| Backend host URL | `https://buildflow-1b7g.onrender.com` |
| Mobile / web host | `https://buildflow-mobile.vercel.app` (Production Branch = this branch) |
| Auth / JWT / Redis | profile secrets only — not in git |

### CORS / API URL (Vercel + Render)

Prefer **same-origin API** on Vercel (avoids browser CORS):

1. `apps/mobile/vercel.json` rewrites `/api/*` → `https://buildflow-1b7g.onrender.com/api/*`
2. Vercel env:

```text
EXPO_PUBLIC_API_URL=https://buildflow-mobile.vercel.app/api
EXPO_PUBLIC_APP_VARIANT=inventory
EXPO_PUBLIC_ENTERPRISE_IM=1
```

`EXPO_PUBLIC_ENTERPRISE_IM=1` is set automatically in `pnpm build:web` on this branch. The public/auth UI shows **Sree Vijaya Sales** branding (IM-only, login + invite only). Optional override in `~/secrets/buildflow/im-sreevijayasales/mobile.env`; set `EXPO_PUBLIC_ENTERPRISE_IM=0` only if you need to preview SaaS dual-product copy locally.

(not the Render host). Redeploy Vercel after changing.

Render still needs a sensible `CORS_ORIGIN` for direct/native clients:

```text
CORS_ORIGIN=http://localhost:3000,http://localhost:8081,http://localhost:8082,http://localhost:19006,https://buildflow-mobile.vercel.app
```

Also on Render: `REDIS_URL` must be `rediss://…` (Upstash TLS), `OTP_TEST_PHONES` for demo mobiles, and working MSG91 for real SMS.

## Migrations (IM-only baseline)

After the ERP strip, this branch starts from an IM-only baseline and adds forward-only migrations:

- `apps/backend/prisma/migrations/20261209160000_im_baseline`
- `apps/backend/prisma/migrations/20260326120000_inbound_customer_pos` (inbound PO inbox)
- `apps/backend/prisma/migrations/20261219120000_po_mailroom` (mailroom SLA ship-by, external invoice staging docs)

Do **not** cherry-pick migration folders from `main`. Port schema changes as **new** migrations on this branch.

## Incoming customer POs

See **[INBOUND_CUSTOMER_POS.md](./INBOUND_CUSTOMER_POS.md)** for Gmail IMAP, WhatsApp linked-device setup, LLM env, review flow, and troubleshooting.

## Dispatch-first fulfillment (partial batches)

Customer POs are **Sales Orders**. After confirm in **PO inbox → Board** (mailroom), clerks stage lines on draft rides without leaving the inbox; **Start ride** on the trip board still performs stock OUT (see [ENTERPRISE_DISPATCH_UX_COPY.md](./ENTERPRISE_DISPATCH_UX_COPY.md)). Stock also ships in waves from **Sales → Dispatch & challans**:

- **Ready to ship** lists open line qty; **Dispatch trip** assigns qty + vehicle per line. Every live dispatch creates a **delivery run** (even one truck / one order) and stock OUT + challan(s) per customer × vehicle.
- **Sales orders** show shipped/ordered per line, a **Partial** badge when applicable, and a shipment history of challans.
- **Challan history** shows **Trip {runNumber} · vehicle label** when linked to a run; audit fields include `dispatched_at` and line qty; partial progress on `sales_order_lines.delivered_qty`.
- **Vehicles:** company **Fleet** (`/inventory/fleet`, `GET/POST/PATCH /api/inventory/fleet-vehicles`) — own lorries and standing hired trucks; dispatch sheet also supports one-off **Hired transport** with transporter name.
- **Trips** sub-tab under **Dispatch & challans**: day board for **draft** and **dispatched** runs; save draft without stock move, dispatch from board when ready.
- **Times:** dispatch records `dispatched_at` (editable at dispatch); optional **planned departure** per vehicle and **tentative reach** per line/challan; soft overlap warning when the same fleet plate is double-booked.
- **Schedule** tab = customer **promised** delivery date on the SO; **Trips** = execution plan (vehicle + tentative reach).
- In-app notifications: `SALES_ORDER_PARTIAL_DISPATCH` / `SALES_ORDER_FULLY_DELIVERED` for owners and inventory managers.
- **Draft challan only** remains available for paperwork before stock move; dispatching that challan still records an auto **delivery run** for trip labels in history.
- **Invoicing** is manual per shipment: `POST /delivery-challans/:id/invoice` (one invoice per challan). Sales order becomes `INVOICED` only when every line is fully billed; partial ship stays `CONFIRMED` with **Ship** still available.

### Removed (legacy shipping)

- B2B `PATCH /api/inventory/b2b/sales-orders/:id/shipping` (status-only ship/deliver without stock/challan).
- Delivery-run **deliver** HTTP API (mark entire run delivered without per-challan flow).
- Migrations on enterprise Neon must include `20261213130000_invoice_shipment_link`, `20261213140000_fleet_dispatch_timing`, and `20261213150000_delivery_run_ride_name` after deploy (`pnpm db:migrate:deploy`). Until `ride_name` is applied, **Add to ride** / **Trips** APIs return errors (500 or explicit migration message).
- **Local Jest integration** (`buildflow_test`): enterprise IM uses migration folder `20261209160000_im_baseline` as the schema baseline. Fresh `pnpm db:test:reset` can fail if older-dated folders (e.g. `20260326120000_inbound_customer_pos`) run before that baseline; restore from a working test snapshot or apply baseline SQL before incremental migrations. Mailroom integration: `pnpm test src/__tests__/integration/mailroom-board.integration.test.ts`.
- Staff fulfillment is always **stock OUT + challan** via a trip (run builder or draft-challan dispatch).

Wipe **all** sales orders (any status), **invoices**, **vendor bills**, inbound customer POs, vendor POs, GRNs, rides (delivery runs), and challans. Runs in short steps (not one long transaction); rebuilds on-hand from remaining stock movements:

```bash
cd apps/backend && pnpm db:clean-enterprise-fulfillment --name "Sree Vijaya Sales" --yes
```

Draft-only reset: add `--draft-only` (no `--yes`). PO inbox only: `pnpm db:clean-po-inbox --name "Sree Vijaya Sales"`.
