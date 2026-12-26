import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';

const KEY = ['product-aliases'] as const;

export type ProductAliasDashboard = {
  totalVerifiedAliases: number;
  customerSpecificAliases: number;
  companyWideAliases: number;
  customersCovered: number;
  pendingReviewAliases: number;
  conflictingMappings: number;
  deactivatedAliases: number;
  correctionsInPeriod: number;
  periodDays: number;
};

export type ProductAliasRow = {
  id: string;
  displayDescription: string;
  masterProductName: string;
  masterSku: string | null;
  customerId: string | null;
  customerName: string | null;
  scope: 'COMPANY' | 'CUSTOMER';
  status: string;
  usageCount: number;
  lastUsedAt: string | null;
  createdAt: string;
  resourceId: string;
};

export type ProductAliasConflictBundle = {
  specConflictCount: number;
  specConflictsTruncated: boolean;
  pendingReviewCount: number;
  pendingReview: ProductAliasRow[];
  specConflictEvents: Array<{
    id: string;
    createdAt: string;
    payload: unknown;
    alias: ProductAliasRow | null;
  }>;
};

export type ProductAliasLearningEvent = {
  id: string;
  eventType: string;
  createdAt: string;
  displayDescription: string | null;
  masterProductName: string | null;
  masterSku: string | null;
  customerName: string | null;
  payload: unknown;
};

export function useProductAliasDashboard(days = 30) {
  return useQuery({
    queryKey: [...KEY, 'dashboard', days],
    queryFn: async () => {
      const res = await apiFetch<{ success: boolean; data: ProductAliasDashboard }>(
        `/inventory/product-aliases/dashboard?days=${days}`,
      );
      return res.data;
    },
  });
}

export function useProductAliasList(params: {
  q?: string;
  page?: number;
  pageSize?: number;
  status?: string;
  scope?: string;
}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  qs.set('page', String(params.page ?? 1));
  qs.set('pageSize', String(params.pageSize ?? 25));
  if (params.status) qs.set('status', params.status);
  if (params.scope) qs.set('scope', params.scope);
  return useQuery({
    queryKey: [...KEY, 'list', params],
    queryFn: async () => {
      const res = await apiFetch<{
        success: boolean;
        data: { total: number; page: number; pageSize: number; items: ProductAliasRow[] };
      }>(`/inventory/product-aliases?${qs.toString()}`);
      return res.data;
    },
  });
}

export function useProductAliasConflicts() {
  return useQuery({
    queryKey: [...KEY, 'conflicts'],
    queryFn: async () => {
      const res = await apiFetch<{ success: boolean; data: ProductAliasConflictBundle }>(
        '/inventory/product-aliases/conflicts',
      );
      return res.data;
    },
  });
}

export function useProductAliasLearning(page = 1) {
  return useQuery({
    queryKey: [...KEY, 'learning', page],
    queryFn: async () => {
      const res = await apiFetch<{
        success: boolean;
        data: { total: number; items: ProductAliasLearningEvent[] };
      }>(`/inventory/product-aliases/learning?page=${page}&pageSize=30`);
      return res.data;
    },
  });
}

function invalidateAliasQueries(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: KEY });
}

export function useApproveProductAlias() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/inventory/product-aliases/${id}/approve`, { method: 'POST' }),
    onSuccess: () => invalidateAliasQueries(qc),
  });
}

export function useRejectProductAlias() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/inventory/product-aliases/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'REJECTED' }),
      }),
    onSuccess: () => invalidateAliasQueries(qc),
  });
}

export function usePromoteProductAlias() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (aliasId: string) =>
      apiFetch('/inventory/product-aliases/promote', {
        method: 'POST',
        body: JSON.stringify({ aliasId }),
      }),
    onSuccess: () => invalidateAliasQueries(qc),
  });
}