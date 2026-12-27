/**
 * BuildFlow - React Query hooks for the item master (/resources).
 */
import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { apiFetch, apiFetchList, ApiError, type ApiListMeta } from '@/lib/api-client';
import type { CreateResourceInput, UpdateResourceInput } from '@buildflow/shared';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system';
import { Alert } from 'react-native';
import { itemImageUploadBody, normalizeItemImageType, type ItemImageType } from '@/utils/item-image-upload';

// ---------------------------------------------------------------------------
// Types (mirror backend shapes)
// ---------------------------------------------------------------------------

export interface Resource {
  id: string;
  name: string;
  type: 'LABOUR' | 'MATERIAL' | 'EQUIPMENT' | 'SUBCONTRACTOR';
  unit: string;
  rate: string;
  mrp?: string | number | null;
  mrpUpdatedAt?: string | null;
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.7): vendor unit cost + running
  // WAC (read-only). `rate` remains the selling price.
  costPrice?: string | number | null;
  avgCost?: string | number | null;
  gstRate: string;
  hsnSacCode: string | null;
  brandOrSpec?: string | null;
  genericName?: string | null;
  category: string | null;
  imageUrl: string | null;
  lastRateUpdatedAt: string | null;
  isActive: boolean;
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 1.2): optional item master fields.
  sku?: string | null;
  itemCode?: string | null;
  barcode?: string | null;
  secondaryUnit?: string | null;
  conversionFactor?: string | number | null;
  /** Multi-unit rows when company.multiUnitEnabled. */
  units?: Array<{
    id?: string;
    companyUnitId?: string;
    unitName: string;
    isBase: boolean;
    conversionToBase: number;
    rate?: number | null;
    distributorRate?: number | null;
    customerRate?: number | null;
    costPrice?: number | null;
  }> | null;
  reorderPoint?: string | number | null;
  trackingMode?: 'NONE' | 'BATCH_EXPIRY';
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 4.1): procurement automation fields.
  preferredVendorId?: string | null;
  reorderQty?: string | number | null;
  leadTimeDays?: number | null;
  /** ICE_CREAM: when true, item appears in Icecream-inventory-buyer catalog. */
  b2bPublished?: boolean;
  /** ICE_CREAM B2B: sell ₹ for distributor role. */
  distributorRate?: string | number | null;
  /** ICE_CREAM B2B: sell ₹ for customer role. */
  customerRate?: string | number | null;
  /** Manufacturer vertical only: finished product vs material. */
  manufactureItemKind?: 'FINISHED' | 'MATERIAL' | null;
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export interface MaterialsListResult {
  data: Resource[];
  meta: ApiListMeta;
}

/** Resource kinds the catalog picker can fetch. 'ALL' drops the type filter. */
export type ResourceKindFilter = 'MATERIAL' | 'LABOUR' | 'EQUIPMENT' | 'SUBCONTRACTOR' | 'ALL';

export const MATERIALS_PAGE_SIZE = 50;

export const materialKeys = {
  all: ['materials'] as const,
  list: (params: { search?: string; page?: number; limit?: number; type?: ResourceKindFilter }) =>
    ['materials', params] as const,
  infinite: (params: { search?: string; limit?: number; type?: ResourceKindFilter }) =>
    ['materials', 'infinite', params] as const,
};

function buildMaterialsPath(params: {
  search?: string;
  page?: number;
  limit?: number;
  type?: ResourceKindFilter;
}) {
  const page = params.page ?? 1;
  const limit = params.limit ?? 200;
  const type = params.type ?? 'MATERIAL';
  const qs = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (type !== 'ALL') qs.set('type', type);
  const search = params.search?.trim();
  if (search) qs.set('search', search);
  return `/resources?${qs}`;
}

function isMaterialsInfiniteData(
  value: MaterialsListResult | InfiniteData<MaterialsListResult>,
): value is InfiniteData<MaterialsListResult> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'pages' in value &&
    Array.isArray((value as InfiniteData<MaterialsListResult>).pages)
  );
}

function patchMaterialsCaches(qc: QueryClient, patch: (prev: MaterialsListResult) => MaterialsListResult) {
  // Only material-bearing lists are patched (labour/equipment/subcontract lists
  // refetch via the invalidateQueries each caller issues right after).
  qc.setQueriesData<MaterialsListResult | InfiniteData<MaterialsListResult>>(
    {
      queryKey: materialKeys.all,
      predicate: (q: { queryKey: readonly unknown[] }) => {
        if (q.queryKey[1] === 'infinite') return true;
        const t = (q.queryKey[1] as { type?: ResourceKindFilter } | undefined)?.type;
        return t === undefined || t === 'MATERIAL' || t === 'ALL';
      },
    },
    (prev: MaterialsListResult | InfiniteData<MaterialsListResult> | undefined) => {
      if (!prev) return prev;
      if (isMaterialsInfiniteData(prev)) {
        return { ...prev, pages: prev.pages.map((page) => patch(page)) };
      }
      return patch(prev);
    },
  );
}

export function useResource(resourceId: string | undefined) {
  return useQuery({
    queryKey: ['resource', resourceId] as const,
    queryFn: async () => {
      try {
        return await apiFetch<Resource>(`/resources/${resourceId}`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    enabled: !!resourceId,
    staleTime: 5 * 60 * 1000,
    throwOnError: false,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status === 404) return false;
      return failureCount < 2;
    },
  });
}

/** Preflight before inbound PO confirm — stale extract ids must not reach PATCH/accept. */
export async function fetchResourceOrNull(resourceId: string): Promise<Resource | null> {
  try {
    return await apiFetch<Resource>(`/resources/${resourceId}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

export function useMaterials(opts?: {
  search?: string;
  page?: number;
  limit?: number;
  enabled?: boolean;
  /** Defaults to MATERIAL so existing callers keep material-only lists. */
  type?: ResourceKindFilter;
}) {
  const page = opts?.page ?? 1;
  const limit = opts?.limit ?? MATERIALS_PAGE_SIZE;
  const search = opts?.search?.trim() ?? '';
  const type = opts?.type ?? 'MATERIAL';

  return useQuery({
    queryKey: materialKeys.list({ search, page, limit, type }),
    queryFn: async ({ signal }) => {
      const pageSize = Math.min(limit, 500);
      const { data, meta } = await apiFetchList<Resource>(
        buildMaterialsPath({ search, page, limit: pageSize, type }),
        { signal },
      );
      return { data, meta };
    },
    staleTime: 5 * 60 * 1000,
    enabled: opts?.enabled !== false,
  });
}

/** Item master on Stock → Items: 50 rows per API page; call `fetchNextPage` at list end. */
export function useMaterialsInfinite(opts?: {
  search?: string;
  limit?: number;
  enabled?: boolean;
  type?: ResourceKindFilter;
}) {
  const pageSize = Math.min(opts?.limit ?? MATERIALS_PAGE_SIZE, 500);
  const search = opts?.search?.trim() ?? '';
  const type = opts?.type ?? 'MATERIAL';

  return useInfiniteQuery<
    MaterialsListResult,
    Error,
    InfiniteData<MaterialsListResult>,
    ReturnType<typeof materialKeys.infinite>,
    number
  >({
    queryKey: materialKeys.infinite({ search, limit: pageSize, type }),
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const { data, meta } = await apiFetchList<Resource>(
        buildMaterialsPath({ search, page, limit: pageSize, type }),
        { signal },
      );
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      const { page, totalPages } = lastPage.meta;
      return page < totalPages ? page + 1 : undefined;
    },
    staleTime: 5 * 60 * 1000,
    enabled: opts?.enabled !== false,
  });
}

/**
 * First page of the material catalog for pickers/modals.
 * Large tenants (4k+ SKUs): use server `search` on the modal or `useMaterialsInfinite` on list screens.
 */
export function useResources() {
  return useQuery({
    queryKey: ['resources', 'picker-page'] as const,
    queryFn: async () => {
      const { data, meta } = await apiFetchList<Resource>(
        buildMaterialsPath({ type: 'MATERIAL', page: 1, limit: MATERIALS_PAGE_SIZE }),
      );
      return { data, meta };
    },
    staleTime: 5 * 60 * 1000,
  });
}

async function readItemImage(uri: string, hintedType?: string): Promise<{ contentType: ItemImageType; dataBase64: string }> {
  const fromDataUrl = itemImageUploadBody(uri, hintedType);
  if (fromDataUrl) return fromDataUrl;
  const ext = uri.split('?')[0]?.split('.').pop()?.toLowerCase();
  const fromExt =
    ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'heic' || ext === 'heif' ? 'image/heic' : hintedType;
  const dataBase64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  return { contentType: normalizeItemImageType(fromExt), dataBase64 };
}

export function useUploadMaterialImage() {
  return useMutation({
    mutationFn: async (input: { uri: string; filename: string; contentType: string }) => {
      const file = await readItemImage(input.uri, input.contentType);
      const { imageUrl } = await apiFetch<{ imageUrl: string }>('/resources/image/upload', {
        method: 'POST',
        body: JSON.stringify({ contentType: file.contentType, dataBase64: file.dataBase64 }),
      });
      return imageUrl;
    },
  });
}

export function useCreateResource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateResourceInput) =>
      apiFetch<Resource>('/resources', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (created) => {
      if (created.type === 'MATERIAL') {
        patchMaterialsCaches(qc, (prev) => ({
          data: [created, ...(prev.data ?? []).filter((r) => r.id !== created.id)],
          meta: { ...prev.meta, total: prev.meta.total + 1 },
        }));
      }
      qc.invalidateQueries({ queryKey: materialKeys.all });
      qc.invalidateQueries({ queryKey: ['resources'] });
    },
  });
}

export function useUpdateResource(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateResourceInput) =>
      apiFetch<Resource>(`/resources/${id}`, { method: 'PUT', body: JSON.stringify(input) }),
    onSuccess: (updated) => {
      patchMaterialsCaches(qc, (prev) => ({
        ...prev,
        data: (prev.data ?? []).map((r) => (r.id === updated.id ? updated : r)),
      }));
      qc.setQueryData(['resource', updated.id], updated);
      qc.invalidateQueries({ queryKey: materialKeys.all });
      qc.invalidateQueries({ queryKey: ['resources'] });
      qc.invalidateQueries({ queryKey: ['resources', id, 'price-history'] });
    },
  });
}

export function useDeleteResource() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ success: boolean }>(`/resources/${id}`, { method: 'DELETE' }),
    onSuccess: (_data, id) => {
      patchMaterialsCaches(qc, (prev) => ({
        data: (prev.data ?? []).filter((r) => r.id !== id),
        meta: { ...prev.meta, total: Math.max(0, prev.meta.total - 1) },
      }));
      qc.invalidateQueries({ queryKey: materialKeys.all });
      qc.invalidateQueries({ queryKey: ['resources'] });
    },
  });
}
