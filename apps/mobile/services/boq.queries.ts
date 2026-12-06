/**
 * BuildFlow - BOQ React Query hooks.
 */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { invalidateProjectBoq, invalidateProjectCore } from '@/lib/project-query-invalidation';

export interface BoqItem {
  id: string;
  itemCode: string;
  description: string;
  unit: string;
  quantity: string;
  rate: string;
  amount: string;
  category: string | null;
  section?: string | null;
  /** Catalog material from linked estimate item, when set. */
  resourceId?: string | null;
  /** Catalog HSN/SAC when resourceId is linked (for RA invoice lines). */
  hsnSacCode?: string | null;
  /** Catalog GST % when resourceId is linked. */
  gstRate?: number;
  /** Catalog type of the linked resource (MATERIAL, LABOUR, EQUIPMENT, SUBCONTRACTOR). */
  resourceType?: 'MATERIAL' | 'LABOUR' | 'EQUIPMENT' | 'SUBCONTRACTOR';
  /** Rate analysis from linked estimate item (for composite BOQ items). */
  rateAnalysisId?: string | null;
  sanctionedQty?: number;
  executedQty?: number;
  procuredQty?: number;
  billedCumulativeQty?: number;
  balanceQty?: number;
  progressPct?: number;
  billableQty?: number;
  /** On-hand qty at site store (from GRN receipts), for MATERIAL lines linked to catalog. */
  stockQty?: number;
  subIssuedQty?: number;
  /** R14-VO1: Approved change order numbers that modified this line. */
  variationNumbers?: string[];
}

export interface BoqSectionGroup {
  section: string;
  items: BoqItem[];
  amount: number;
}

export interface BoqGroup {
  category: string;
  amount: number;
}

export interface BoqListResponse {
  items: BoqItem[];
  grouped: BoqGroup[];
  sectionGrouped: BoqSectionGroup[];
  total: number;
}

export interface BoqVsActualLine {
  id: string;
  itemCode: string;
  description: string;
  unit: string;
  category: string | null;
  section?: string | null;
  sanctionedQty: number;
  executedQty: number;
  billedCumulativeQty: number;
  billableQty: number;
  progressPct: number;
  boqAmount: number;
  actualSpend: number;
  variance: number;
}

export interface ResourceUtilRow {
  resourceId: string;
  name: string;
  unit: string;
  type: string;
  planned: number;
  used: number;
  variance: number;
  usedPct: number;
}

export function useBoq(projectId: string) {
  return useQuery({
    queryKey: ['projects', projectId, 'boq'] as const,
    // Cache-busting timestamp prevents stale HTTP 304 responses from
    // hiding newly-added fields (like rateAnalysisId).
    queryFn: () => apiFetch<BoqListResponse>(`/projects/${projectId}/boq?_t=${Date.now()}`),
    enabled: !!projectId,
  });
}

export function useBoqVsActual(projectId: string) {
  return useQuery({
    queryKey: ['projects', projectId, 'boq', 'vs-actual'] as const,
    queryFn: () =>
      apiFetch<{ lines: BoqVsActualLine[]; categoryTotals: Array<{ category: string; actualSpend: number }> }>(
        `/projects/${projectId}/boq/vs-actual`,
      ),
    enabled: !!projectId,
  });
}

export function useResourceUtilization(projectId: string) {
  return useQuery({
    queryKey: ['projects', projectId, 'resources', 'utilization'] as const,
    queryFn: () => apiFetch<ResourceUtilRow[]>(`/projects/${projectId}/resources/utilization`),
    enabled: !!projectId,
  });
}

export function useRecordBoqMeasurement(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      boqItemId,
      quantity,
      notes,
    }: {
      boqItemId: string;
      quantity: number;
      notes?: string;
    }) =>
      apiFetch<{ measurement: unknown; executedQty: number }>(`/boq/${boqItemId}/measurements`, {
        method: 'POST',
        body: JSON.stringify({ quantity, notes }),
      }),
    onSuccess: () => {
      invalidateProjectBoq(qc, projectId);
      invalidateProjectCore(qc, projectId);
    },
  });
}
