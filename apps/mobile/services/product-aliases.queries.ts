import { useQuery } from '@tanstack/react-query';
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

export function useProductAliasLearning(page = 1) {
  return useQuery({
    queryKey: [...KEY, 'learning', page],
    queryFn: async () => {
      const res = await apiFetch<{ success: boolean; data: { items: unknown[] } }>(
        `/inventory/product-aliases/learning?page=${page}&pageSize=30`,
      );
      return res.data;
    },
  });
}