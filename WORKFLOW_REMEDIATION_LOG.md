# Workflow remediation log (second pass)

Base reviewed commit: `391c646ac0ca9165bcb959b85b3f7f9e6ac0e41b`  
Branch: `enterprise/im-sreevijayasales`  
No new DB migrations in this pass.

## Phase 1 — Atomic inbound accept/reject

- `inbound-order.service.ts`: `SELECT … FOR UPDATE`, conditional terminal `updateMany`, draft SO confirm/cancel inside the same transaction.
- Tests: integration accept/accept, accept/reject, reject/reject (+ existing idempotent cases).

## Phase 2 — Dispatch reconciliation aggregation

- `mailroom-dispatch-reconciliation.service.ts`: `splitStockOutBaseAcrossChallanResourceLines` per DC resource bucket.
- Tests: unit cases (duplicate lines, multi-challan independence, partial/zero OUT, unit factor, batch line keys).

## Phase 3 — Board pagination UX

- `inbound-orders.queries.ts`: cursor tail pages, `loadMoreAccepted` / `loadMoreIncoming`, merge dedupe.
- `PoMailroomBoard.tsx`: Load more controls.
- Tests: `mailroom-board-pagination.test.ts` merge dedupe.

## Phase 4 — Mobile docking

- `PoMailroomBoard.tsx`: packing uses shared `mobilePoFlight` (no packing-only bypass).

## Phase 5 — Dispatch concurrency

- `dispatch-stock.helper.ts`: remaining-qty SQL claim on `sales_order_lines`.
- Integration: parallel direct-dispatch cannot ship more than line qty.

## Validation (run after edits)

- `pnpm --filter @buildflow/shared run build` — pass
- `apps/backend` `pnpm exec tsc --noEmit` — pass (after accept tx slim-down)
- `pnpm test mailroom-dispatch-reconciliation.test.ts mailroom-board.test.ts` — 29 pass
- `pnpm test mailroom-board.integration.test.ts` — 11/11 pass (`buildflow_test` + `.env.test`)
- Accept tx slim-down: mailroom ship-by, line seeding, and alias learning moved post-commit (lock + SO confirm + inbound terminal update only inside tx)
- `EXPO_PUBLIC_ENTERPRISE_IM=1 pnpm --filter @buildflow/mobile run typecheck` — pass
- `apps/mobile` `pnpm test mailroom-board-pagination` — pass

## Third pass (`cb6bf25` →)

- **Accept/reject:** draft SO create/rebuild only after `FOR UPDATE`; orphan draft cleanup on failed accept.
- **Pagination:** tail entries keyed by filter + generation; first-page refetch clears tail; stale load-more discarded; per-lane errors surfaced.
- **Mobile dock:** lane API runs after animation; move epoch + unmount-safe promise handling.
- Tests: integration orphan-draft race; expanded pagination lifecycle unit tests.

## Final third-pass verification (`1f2cf1e` →)

- **Finding:** `rebuildDraftSalesOrder()` used global `prisma` inside accept `$transaction` (draft SO escaped outer rollback).
- **Fix:** `rebuildDraftSalesOrderInTx()` — SO create/cancel + `nextSequentialNumberTx` on transaction client; reads (customer/rates) stay global.
- Pagination: `canStartLaneLoadMore`, independent cursor helpers; failed dock refetches board.
- **Commands run:**
  - `pnpm --filter @buildflow/shared run build` — pass
  - `apps/backend pnpm exec tsc --noEmit` — pass
  - `pnpm test mailroom-dispatch-reconciliation mailroom-board inbound-order.accept-failure` — 30 pass
  - `pnpm test mailroom-board.integration.test.ts` — 14 pass
  - `EXPO_PUBLIC_ENTERPRISE_IM=1 pnpm --filter @buildflow/mobile run typecheck` — pass
  - `pnpm test mailroom-board-pagination mailroom-mobile-dock-lifecycle` — 8 pass