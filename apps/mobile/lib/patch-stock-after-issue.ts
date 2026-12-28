/**
 * Optimistic cache updates after stock issue / counter checkout.
 * Avoids polling refetches until the DB reflects the mutation.
 */
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import {
  expansionKeys,
  type StockBalanceLiteRow,
  type StockSummaryPage,
  type StockSummaryRow,
} from '@/services/expansion.queries';

export type IssueLineOnHand = {
  resourceId: string;
  quantityOnHand: number;
  quantityIssued: number;
};

function patchSummaryRow(row: StockSummaryRow, line: IssueLineOnHand): StockSummaryRow {
  return {
    ...row,
    balance: line.quantityOnHand,
    issued: round3(Number(row.issued) + line.quantityIssued),
    inventoryValue: round2(Number(row.unitCost ?? 0) * line.quantityOnHand),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function patchStockCachesAfterIssue(
  qc: QueryClient,
  projectId: string,
  locationId: string | undefined,
  lines: IssueLineOnHand[],
): void {
  if (lines.length === 0) return;
  const byId = new Map(lines.map((l) => [l.resourceId, l]));

  qc.setQueriesData<StockBalanceLiteRow[]>(
    { queryKey: [...expansionKeys.stockBalancesLite(projectId)] },
    (old: StockBalanceLiteRow[] | undefined) => {
      if (!old?.length) return old;
      return old.map((r: StockBalanceLiteRow) => {
        const hit = byId.get(r.resourceId);
        return hit ? { ...r, balance: hit.quantityOnHand } : r;
      });
    },
  );

  qc.setQueriesData<InfiniteData<StockSummaryPage>>(
    { queryKey: ['procurement', 'stock', 'summary', 'infinite', projectId] },
    (old: InfiniteData<StockSummaryPage> | undefined) => {
      if (!old) return old;
      return {
        ...old,
        pages: old.pages.map((page: StockSummaryPage) => ({
          ...page,
          data: page.data.map((row: StockSummaryRow) => {
            const hit = byId.get(row.resourceId);
            return hit ? patchSummaryRow(row, hit) : row;
          }),
        })),
      };
    },
  );

  qc.setQueriesData<StockSummaryRow[]>(
    { queryKey: [...expansionKeys.stockSummary(projectId)] },
    (old: StockSummaryRow[] | undefined) => {
      if (!old?.length) return old;
      return old.map((row: StockSummaryRow) => {
        const hit = byId.get(row.resourceId);
        return hit ? patchSummaryRow(row, hit) : row;
      });
    },
  );
}