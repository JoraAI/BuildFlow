import React, { useCallback, useMemo, useState } from 'react';
import { Select, type SelectOption } from '@/components/ui';
import {
  useInventoryServerSearch,
  inventorySearchHint,
  INVENTORY_SERVER_SEARCH_MIN_CHARS,
} from '@/hooks/useInventoryServerSearch';
import { matchesInventoryResourceSearch } from '@/utils/inventory-filters';
import {
  useMaterialsInfinite,
  useResource,
  MATERIALS_PAGE_SIZE,
  type Resource,
} from '@/services/estimate.queries';

export type ResourcePickerSelectProps = {
  value?: string;
  onChange: (resourceId: string | undefined) => void;
  onResourcePicked?: (resource: Resource) => void;
  excludeResourceIds?: Set<string>;
  /** When set, only these resource ids appear (e.g. invoice-linked SKUs). */
  allowedResourceIds?: string[];
  placeholder?: string;
  compact?: boolean;
  disabled?: boolean;
  title?: string;
  /** Optional subtitle override (return qty, on-hand, etc.) */
  subtitleFor?: (resource: Resource) => string | undefined;
  metaFor?: (resource: Resource) => string | undefined;
};

export function ResourcePickerSelect({
  value,
  onChange,
  onResourcePicked,
  excludeResourceIds,
  allowedResourceIds,
  placeholder = 'Select item…',
  compact,
  disabled,
  title = 'Select item',
  subtitleFor,
  metaFor,
}: ResourcePickerSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const {
    apiSearchQuery,
    debouncedQuery,
    isSearchBelowMin,
    isSearchReloading,
  } = useInventoryServerSearch(search);
  const { data: selectedResource } = useResource(value);

  const catalogQueryEnabled =
    open && allowedResourceIds === undefined && !isSearchReloading;

  const {
    data: materialsInfinite,
    isLoading,
    isFetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useMaterialsInfinite({
    search: apiSearchQuery,
    limit: MATERIALS_PAGE_SIZE,
    enabled: catalogQueryEnabled,
    type: 'MATERIAL',
  });

  const catalogMaterialsRaw = useMemo(() => {
    if (isSearchReloading) return [];
    return materialsInfinite?.pages.flatMap((p) => p.data) ?? [];
  }, [materialsInfinite, isSearchReloading]);

  const catalogMaterials = useMemo(() => {
    const q = apiSearchQuery || debouncedQuery;
    if (!q) return catalogMaterialsRaw;
    return catalogMaterialsRaw.filter((r: Resource) => matchesInventoryResourceSearch(r, q));
  }, [catalogMaterialsRaw, apiSearchQuery, debouncedQuery]);

  const catalogTotal = materialsInfinite?.pages[0]?.meta.total ?? catalogMaterialsRaw.length;

  const buildOption = useCallback(
    (r: Resource): SelectOption => {
      const subtitle =
        subtitleFor?.(r) ??
        ([r.sku, r.genericName].filter(Boolean).join(' · ') || undefined);
      return {
        value: r.id,
        title: r.name,
        subtitle,
        meta: metaFor?.(r),
      };
    },
    [subtitleFor, metaFor],
  );

  const options = useMemo(() => {
    const fromSearch = catalogMaterials.filter((r: Resource) => {
      if (excludeResourceIds?.has(r.id)) return false;
      if (allowedResourceIds !== undefined && !allowedResourceIds.includes(r.id)) return false;
      return true;
    });
    const map = new Map<string, SelectOption>();
    for (const r of fromSearch) map.set(r.id, buildOption(r));
    if (selectedResource && !excludeResourceIds?.has(selectedResource.id)) {
      if (allowedResourceIds === undefined || allowedResourceIds.includes(selectedResource.id)) {
        map.set(selectedResource.id, buildOption(selectedResource));
      }
    }
    return Array.from(map.values());
  }, [
    catalogMaterials,
    selectedResource,
    excludeResourceIds,
    allowedResourceIds,
    buildOption,
  ]);

  const loadMore = useCallback(() => {
    if (isSearchReloading) return;
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, isSearchReloading]);

  const pageStatus = useMemo(() => {
    const hint = inventorySearchHint(search, isSearchBelowMin, isSearchReloading);
    if (hint) return hint;
    if (apiSearchQuery) {
      const n = catalogMaterials.length;
      return n > 0
        ? `${n} match${n === 1 ? '' : 'es'} for “${apiSearchQuery}”`
        : `No items match “${apiSearchQuery}”`;
    }
    if (search.trim().length > 0 && search.trim().length < INVENTORY_SERVER_SEARCH_MIN_CHARS) {
      return `Type at least ${INVENTORY_SERVER_SEARCH_MIN_CHARS} characters to search`;
    }
    if (catalogTotal <= catalogMaterialsRaw.length) {
      return catalogTotal > 0
        ? `${catalogTotal} item${catalogTotal === 1 ? '' : 's'}`
        : undefined;
    }
    return `Showing ${catalogMaterialsRaw.length} of ${catalogTotal} — scroll for more`;
  }, [
    apiSearchQuery,
    catalogMaterials.length,
    catalogMaterialsRaw.length,
    catalogTotal,
    isSearchBelowMin,
    isSearchReloading,
    search,
  ]);

  const listLoading =
    open &&
    (isSearchReloading ||
      (isFetching && !isFetchingNextPage && catalogMaterials.length === 0) ||
      (isLoading && catalogMaterials.length === 0));

  return (
    <Select
      compact={compact}
      disabled={disabled}
      value={value}
      placeholder={placeholder}
      title={title}
      searchPlaceholder="Search name, SKU, code… (4+ chars)"
      options={options}
      serverSideSearch
      loading={listLoading}
      loadingMore={isFetchingNextPage}
      onLoadMore={allowedResourceIds !== undefined ? undefined : loadMore}
      pageStatus={pageStatus}
      searchText={search}
      onSearchTextChange={setSearch}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch('');
      }}
      onChange={(id) => {
        if (!id) {
          onChange(undefined);
          return;
        }
        const picked =
          catalogMaterials.find((r: Resource) => r.id === id) ??
          (selectedResource?.id === id ? selectedResource : undefined);
        if (picked) onResourcePicked?.(picked);
        onChange(id);
      }}
    />
  );
}

/** Keep resources chosen in server-search pickers for rate/unit resolution. */
export function useResourcePickCache() {
  const [cache, setCache] = useState<Map<string, Resource>>(new Map());
  const remember = useCallback((resource: Resource) => {
    setCache((prev) => {
      if (prev.get(resource.id) === resource) return prev;
      const next = new Map(prev);
      next.set(resource.id, resource);
      return next;
    });
  }, []);
  const get = useCallback((id: string) => cache.get(id), [cache]);
  return { remember, get, cache };
}