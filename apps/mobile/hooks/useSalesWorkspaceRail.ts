import { useCallback, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuthStore } from '@/stores/auth.store';

const STORAGE_PREFIX = 'inventory.sales.workspaceRailCollapsed.v1';

export const SALES_RAIL_WIDTH_EXPANDED = 208;
export const SALES_RAIL_WIDTH_COLLAPSED = 40;

export function useSalesWorkspaceRail(enabled: boolean) {
  const userId = useAuthStore((s) => s.user?.id);
  const [collapsed, setCollapsedState] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      if (!userId) {
        setLoaded(true);
        return;
      }
      try {
        const raw = await AsyncStorage.getItem(`${STORAGE_PREFIX}:${userId}`);
        if (!cancelled && (raw === '1' || raw === '0')) setCollapsedState(raw === '1');
      } catch {
        /* keep default */
      } finally {
        if (!cancelled) setLoaded(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [enabled, userId]);

  const setCollapsed = useCallback(
    (next: boolean) => {
      setCollapsedState(next);
      if (userId) void AsyncStorage.setItem(`${STORAGE_PREFIX}:${userId}`, next ? '1' : '0');
    },
    [userId],
  );

  const toggle = useCallback(() => setCollapsed(!collapsed), [collapsed, setCollapsed]);

  return {
    salesRailCollapsed: collapsed,
    setSalesRailCollapsed: setCollapsed,
    toggleSalesRail: toggle,
    salesRailWidth: collapsed ? SALES_RAIL_WIDTH_COLLAPSED : SALES_RAIL_WIDTH_EXPANDED,
    salesRailLoaded: loaded,
  };
}