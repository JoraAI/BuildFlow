/**
 * Optimistic updates for paginated procurement requisition lists (infinite query).
 * Avoids blocking the UI on full list refetches after indent → PO → GRN steps.
 */
import type { QueryClient, InfiniteData } from '@tanstack/react-query';
import type { ApiListMeta } from '@/lib/api-client';
import type { GoodsReceiptSummary, PurchaseOrderSummary, Requisition } from '@/services/expansion.queries';

type ReqPage = { data: Requisition[]; meta: ApiListMeta };

export function requisitionsInfiniteQueryKey(projectId: string) {
  return ['procurement', 'requisitions', projectId, 'infinite'] as const;
}

function updateInfinite(
  qc: QueryClient,
  projectId: string,
  mutate: (pages: ReqPage[]) => ReqPage[],
) {
  const key = requisitionsInfiniteQueryKey(projectId);
  qc.setQueryData<InfiniteData<ReqPage>>(key, (old: InfiniteData<ReqPage> | undefined) => {
    if (!old?.pages?.length) return old;
    return { ...old, pages: mutate(old.pages) };
  });
}

function normalizeRequisition(raw: Record<string, unknown>): Requisition {
  const lines = (raw.lines as Requisition['lines'] | undefined) ?? [];
  return {
    ...(raw as unknown as Requisition),
    purchaseOrders: (raw.purchaseOrders as Requisition['purchaseOrders']) ?? [],
    lines: lines.map((l) => ({ ...l, boqItem: l.boqItem ?? null })),
  };
}

export function prependOrUpdateRequisition(qc: QueryClient, projectId: string, raw: unknown) {
  const req = normalizeRequisition((raw ?? {}) as Record<string, unknown>);
  updateInfinite(qc, projectId, (pages) => {
    const hit = pages.some((p) => p.data.some((r) => r.id === req.id));
    if (hit) {
      return pages.map((p) => ({
        ...p,
        data: p.data.map((r) => (r.id === req.id ? { ...r, ...req } : r)),
      }));
    }
    const [first, ...rest] = pages;
    const meta = first.meta ?? { page: 1, totalPages: 1, total: first.data.length, limit: 20 };
    return [
      {
        ...first,
        data: [req, ...first.data],
        meta: { ...meta, total: (meta.total ?? first.data.length) + 1 },
      },
      ...rest,
    ];
  });
}

function toPoSummary(po: Record<string, unknown>): PurchaseOrderSummary {
  return {
    id: String(po.id),
    poNumber: String(po.poNumber ?? ''),
    status: String(po.status ?? 'APPROVED'),
    vendorName: po.vendorName as string | undefined,
    vendorGstin: po.vendorGstin as string | undefined,
    totalAmount: po.totalAmount != null ? String(po.totalAmount) : undefined,
    lines: (po.lines as PurchaseOrderSummary['lines']) ?? [],
    goodsReceipts: (po.goodsReceipts as GoodsReceiptSummary[]) ?? [],
  };
}

export function attachPurchaseOrderToRequisition(
  qc: QueryClient,
  projectId: string,
  requisitionId: string | null | undefined,
  rawPo: unknown,
) {
  if (!requisitionId) return;
  const po = toPoSummary((rawPo ?? {}) as Record<string, unknown>);
  updateInfinite(qc, projectId, (pages) =>
    pages.map((p) => ({
      ...p,
      data: p.data.map((r) => {
        if (r.id !== requisitionId) return r;
        const existing = r.purchaseOrders ?? [];
        if (existing.some((x) => x.id === po.id)) {
          return {
            ...r,
            purchaseOrders: existing.map((x) => (x.id === po.id ? { ...x, ...po } : x)),
          };
        }
        return { ...r, purchaseOrders: [...existing, po] };
      }),
    })),
  );
}

export function patchPurchaseOrderInList(
  qc: QueryClient,
  projectId: string,
  poId: string,
  patch: Partial<PurchaseOrderSummary>,
) {
  updateInfinite(qc, projectId, (pages) =>
    pages.map((p) => ({
      ...p,
      data: p.data.map((r) => ({
        ...r,
        purchaseOrders: (r.purchaseOrders ?? []).map((po) =>
          po.id === poId ? { ...po, ...patch } : po,
        ),
      })),
    })),
  );
}

export function appendGrnToPurchaseOrder(
  qc: QueryClient,
  projectId: string,
  purchaseOrderId: string,
  rawGrn: unknown,
) {
  const grn = (rawGrn ?? {}) as Record<string, unknown>;
  const summary: GoodsReceiptSummary = {
    id: String(grn.id),
    grnNumber: String(grn.grnNumber ?? ''),
    receivedDate: String(grn.receivedDate ?? new Date().toISOString()),
    lines: ((grn.lines as Array<Record<string, unknown>>) ?? []).map((l) => ({
      resourceId: String(l.resourceId),
      quantity: String(l.quantity),
      unit: String(l.unit),
    })),
  };
  updateInfinite(qc, projectId, (pages) =>
    pages.map((p) => ({
      ...p,
      data: p.data.map((r) => ({
        ...r,
        purchaseOrders: (r.purchaseOrders ?? []).map((po) => {
          if (po.id !== purchaseOrderId) return po;
          const grns = po.goodsReceipts ?? [];
          if (grns.some((g) => g.id === summary.id)) return po;
          return { ...po, goodsReceipts: [...grns, summary] };
        }),
      })),
    })),
  );
}