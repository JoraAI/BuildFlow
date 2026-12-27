/**
 * Sync inventory list filters with expo-router query params (q/status/tab/focus).
 * Params seed local state; typing updates URL via replace (debounced for q).
 *
 * Important: do NOT use router.setParams with empty/undefined values. Expo Router
 * runs decodeURIComponent on param values, and decodeURIComponent(undefined)
 * becomes the literal string "undefined", which then fills controlled search inputs.
 * Build a canonical href (omitting empty keys) and replace instead.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useInventoryServerSearch } from '@/hooks/useInventoryServerSearch';
import { inventoryListHref } from '@/utils/navigation-paths';

function firstParam(v: string | string[] | undefined): string {
  const raw = Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
  // Expo Router can stringify missing values as the literal "undefined"/"null".
  if (!raw || raw === 'undefined' || raw === 'null') return '';
  return raw;
}

function sanitizeSearchText(value: string): string {
  if (!value || value === 'undefined' || value === 'null') return '';
  return value;
}

export function useInventoryListFilters(opts?: {
  defaultTab?: string;
  defaultStatus?: string;
  /** When `server`, search uses min chars + 2s debounce for API-backed lists. */
  searchMode?: 'client' | 'server';
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useLocalSearchParams<{
    q?: string | string[];
    status?: string | string[];
    tab?: string | string[];
    focus?: string | string[];
  }>();

  const paramQ = firstParam(params.q);
  const paramStatus = firstParam(params.status) || opts?.defaultStatus || 'ALL';
  const paramTab = firstParam(params.tab) || opts?.defaultTab || '';
  const paramFocus = firstParam(params.focus);

  const [query, setQueryState] = useState(paramQ);
  const [status, setStatusState] = useState(paramStatus);
  const [tab, setTabState] = useState(paramTab);
  const [focusId, setFocusId] = useState(paramFocus || null);

  const lastApplied = useRef({ q: paramQ, status: paramStatus, tab: paramTab, focus: paramFocus });

  // Seed from URL when inbound params change (cross-nav).
  useEffect(() => {
    const next = { q: paramQ, status: paramStatus, tab: paramTab, focus: paramFocus };
    const prev = lastApplied.current;
    if (next.q !== prev.q) setQueryState(next.q);
    if (next.status !== prev.status) setStatusState(next.status);
    if (next.tab !== prev.tab) setTabState(next.tab);
    if (next.focus !== prev.focus) setFocusId(next.focus || null);
    lastApplied.current = next;
  }, [paramQ, paramStatus, paramTab, paramFocus]);

  const debouncedClient = useDebouncedValue(query, 300);
  const serverSearch = useInventoryServerSearch(query);
  const useServerSearch = opts?.searchMode === 'server';
  const debouncedQuery = useServerSearch ? serverSearch.debouncedQuery : debouncedClient;

  const writeParams = useCallback(
    (patch: { q?: string; status?: string; tab?: string; focus?: string | null }) => {
      const nextQ = sanitizeSearchText(patch.q !== undefined ? patch.q : debouncedQuery).trim();
      const nextStatus = patch.status !== undefined ? patch.status : status;
      const nextTab = patch.tab !== undefined ? patch.tab : tab;
      const nextFocus = patch.focus !== undefined ? patch.focus : focusId;

      const href = inventoryListHref(pathname, {
        q: nextQ || null,
        status: nextStatus && nextStatus.toUpperCase() !== 'ALL' ? nextStatus : null,
        tab: nextTab || null,
        focus: nextFocus || null,
      });
      router.replace(href as never);
    },
    [debouncedQuery, status, tab, focusId, router, pathname],
  );

  useEffect(() => {
    // Wait for the debounce to catch up with the live value, otherwise an
    // inbound param seed (cross-nav) is overwritten by the previous query.
    if (debouncedQuery !== query) return;
    const clean = sanitizeSearchText(debouncedQuery);
    if (clean === lastApplied.current.q) return;
    // Typing must never navigate: router.replace swaps the screen, which remounts
    // the search input and drops focus after every character. Mirror the query
    // into the address bar only (web); native keeps it in local state.
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const href = inventoryListHref(pathname, {
        q: clean.trim() || null,
        status: status && status.toUpperCase() !== 'ALL' ? status : null,
        tab: tab || null,
        focus: focusId || null,
      });
      window.history.replaceState(window.history.state, '', href);
    }
    lastApplied.current = { ...lastApplied.current, q: clean };
  }, [debouncedQuery, query, pathname, status, tab, focusId]);

  const setQuery = useCallback((next: string) => {
    setQueryState(sanitizeSearchText(next));
  }, []);

  const setStatus = useCallback(
    (next: string) => {
      setStatusState(next);
      writeParams({ status: next });
      lastApplied.current = { ...lastApplied.current, status: next };
    },
    [writeParams],
  );

  const setTab = useCallback(
    (next: string) => {
      setTabState(next);
      writeParams({ tab: next, status: 'ALL' });
      setStatusState('ALL');
      lastApplied.current = { ...lastApplied.current, tab: next, status: 'ALL' };
    },
    [writeParams],
  );

  const clearFocus = useCallback(() => {
    setFocusId(null);
    writeParams({ focus: null });
    lastApplied.current = { ...lastApplied.current, focus: '' };
  }, [writeParams]);

  const clearAll = useCallback(() => {
    setQueryState('');
    setStatusState('ALL');
    setFocusId(null);
    writeParams({ q: '', status: 'ALL', focus: null });
    lastApplied.current = {
      q: '',
      status: 'ALL',
      tab: lastApplied.current.tab,
      focus: '',
    };
  }, [writeParams]);

  const safeQuery = sanitizeSearchText(query);
  const safeDebouncedQuery = sanitizeSearchText(debouncedQuery);

  const isFiltered = useMemo(
    () =>
      Boolean(safeQuery.trim()) ||
      (status && status.toUpperCase() !== 'ALL') ||
      Boolean(focusId),
    [safeQuery, status, focusId],
  );

  return {
    query: safeQuery,
    setQuery,
    debouncedQuery: safeDebouncedQuery,
    apiSearchQuery: useServerSearch ? serverSearch.apiSearchQuery : safeDebouncedQuery,
    isSearchDebouncePending: useServerSearch ? serverSearch.isSearchDebouncePending : false,
    isSearchBelowMin: useServerSearch ? serverSearch.isSearchBelowMin : false,
    isSearchReloading: useServerSearch ? serverSearch.isSearchReloading : false,
    status,
    setStatus,
    tab,
    setTab,
    focusId,
    clearFocus,
    clearAll,
    isFiltered,
  };
}
