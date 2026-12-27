import { useMemo } from 'react';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import {
  INVENTORY_SERVER_SEARCH_DEBOUNCE_MS,
  INVENTORY_SERVER_SEARCH_MIN_CHARS,
  inventorySearchQueryForApi,
  normalizeInventorySearchQuery,
} from '@/utils/inventory-filters';

export {
  INVENTORY_SERVER_SEARCH_DEBOUNCE_MS,
  INVENTORY_SERVER_SEARCH_MIN_CHARS,
} from '@/utils/inventory-filters';

/** Debounced server/catalog search: min length, delay, suppress stale results while typing. */
export function useInventoryServerSearch(liveQuery: string) {
  const liveTrim = normalizeInventorySearchQuery(liveQuery);
  const debouncedQuery = useDebouncedValue(liveTrim, INVENTORY_SERVER_SEARCH_DEBOUNCE_MS);
  const isSearchDebouncePending = liveTrim !== debouncedQuery;
  const isSearchBelowMin =
    liveTrim.length > 0 && liveTrim.length < INVENTORY_SERVER_SEARCH_MIN_CHARS;
  const isSearchReloading =
    isSearchDebouncePending && liveTrim.length >= INVENTORY_SERVER_SEARCH_MIN_CHARS;

  const apiSearchQuery = useMemo(() => {
    if (isSearchReloading) return '';
    return inventorySearchQueryForApi(debouncedQuery);
  }, [debouncedQuery, isSearchReloading]);

  return {
    liveTrim,
    debouncedQuery,
    apiSearchQuery,
    isSearchDebouncePending,
    isSearchBelowMin,
    isSearchReloading,
  };
}

export function inventorySearchHint(
  liveQuery: string,
  isSearchBelowMin: boolean,
  isSearchReloading: boolean,
): string | undefined {
  const t = normalizeInventorySearchQuery(liveQuery);
  if (!t) return undefined;
  if (isSearchBelowMin) {
    return `Type at least ${INVENTORY_SERVER_SEARCH_MIN_CHARS} characters to search`;
  }
  if (isSearchReloading) return 'Searching…';
  return undefined;
}
