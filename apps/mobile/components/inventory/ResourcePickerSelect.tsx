import React, { useCallback, useMemo, useState } from 'react';
import { Select, type SelectOption } from '@/components/ui';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { INVENTORY_LIST_PAGE_SIZE } from '@buildflow/shared';
import {
  useMaterialsInfinite,
  useResource,
  type Resource,
} from '@/services/estimate.queries';

export type ResourcePickerSelectProps = {
  value?: string;
  onChange: (resourceId: string | undefined) => void;
  onResourcePicked?: (resource: Resource) => void;
  excludeResourceIds?: Set<string>;
  allowedResourceIds?: string[];
  placeholder?: string;
  compact?: boolean;
  disabled?: boolean;
  title?: string;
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
  const debouncedSearch = useDebouncedValue(search, 300);
  const { data: selectedResource } = useResource(value);

  const materialsQ = useMaterialsInfinite({
    search: debouncedSearch,
    limit: INVENTORY_LIST_PAGE_SIZE,
    enabled: open,
    type: 'MATERIAL',
  });
  const listResult = useMemo(() => {
    const pages = materialsQ.data?.pages ?? [];
    if (pages.length === 0) return undefined;
    const data = pages.flatMap((p) => p.data);
    const meta = pages[pages.length - 1]!.meta;
    return { data, meta };
  }, [materialsQ.data?.pages]);
  const isLoading = materialsQ.isLoading;
  const isFetching = materialsQ.isFetching;

  const buildOption = useCallback(
    (r: Resource): SelectOption => {
      const subtitle =
        subtitleFor?.(r) ??
        ([r.sku, r.brandOrSpec].filter(Boolean).join(' · ') || undefined);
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
    const fromSearch = (listResult?.data ?? []).filter((r: Resource) => {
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
  }, [listResult?.data, selectedResource, excludeResourceIds, allowedResourceIds, buildOption]);

  const onSearchChange = useCallback((q: string) => setSearch(q), []);

  return (
    <Select
      compact={compact}
      disabled={disabled}
      value={value}
      placeholder={placeholder}
      title={title}
      searchPlaceholder="Search name, SKU, code…"
      options={options}
      serverSideSearch
      loading={open && (isLoading || isFetching)}
      onOpenChange={setOpen}
      onSearchChange={onSearchChange}
      hasMore={materialsQ.hasNextPage}
      loadingMore={materialsQ.isFetchingNextPage}
      onEndReached={() => {
        if (materialsQ.hasNextPage && !materialsQ.isFetchingNextPage) {
          void materialsQ.fetchNextPage();
        }
      }}
      onChange={(id) => {
        if (!id) {
          onChange(undefined);
          return;
        }
        const picked =
          listResult?.data.find((r: Resource) => r.id === id) ??
          (selectedResource?.id === id ? selectedResource : undefined);
        if (picked) onResourcePicked?.(picked);
        onChange(id);
      }}
    />
  );
}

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