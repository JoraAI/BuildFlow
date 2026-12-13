/**
 * Desktop inventory shell: main sidebar rail width (expanded vs icon-only).
 * Persisted per user in AsyncStorage.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useWindowDimensions } from 'react-native';
import { useAuthStore } from '@/stores/auth.store';

const STORAGE_PREFIX = 'inventory.shell.sidebarCollapsed.v1';

type InventoryShellNavContextValue = {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  /** Width in px for layout math (240 expanded, 64 collapsed). */
  sidebarWidth: number;
  sidebarLoaded: boolean;
};

const InventoryShellNavContext = createContext<InventoryShellNavContextValue | null>(null);

export const SIDEBAR_WIDTH_EXPANDED = 240;
export const SIDEBAR_WIDTH_COLLAPSED = 64;

export function InventoryShellNavProvider({ children }: { children: React.ReactNode }) {
  const userId = useAuthStore((s) => s.user?.id);
  const { width } = useWindowDimensions();
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(width < 1280);
  const [sidebarLoaded, setSidebarLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!userId) {
        setSidebarCollapsedState(width < 1280);
        setSidebarLoaded(true);
        return;
      }
      try {
        const raw = await AsyncStorage.getItem(`${STORAGE_PREFIX}:${userId}`);
        if (cancelled) return;
        if (raw === '1' || raw === '0') {
          setSidebarCollapsedState(raw === '1');
        } else {
          setSidebarCollapsedState(width < 1280);
        }
      } catch {
        if (!cancelled) setSidebarCollapsedState(width < 1280);
      } finally {
        if (!cancelled) setSidebarLoaded(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [userId, width]);

  const persist = useCallback(
    (collapsed: boolean) => {
      setSidebarCollapsedState(collapsed);
      if (userId) {
        void AsyncStorage.setItem(`${STORAGE_PREFIX}:${userId}`, collapsed ? '1' : '0');
      }
    },
    [userId],
  );

  const toggleSidebar = useCallback(() => {
    persist(!sidebarCollapsed);
  }, [persist, sidebarCollapsed]);

  const value = useMemo(
    () => ({
      sidebarCollapsed,
      setSidebarCollapsed: persist,
      toggleSidebar,
      sidebarWidth: sidebarCollapsed ? SIDEBAR_WIDTH_COLLAPSED : SIDEBAR_WIDTH_EXPANDED,
      sidebarLoaded,
    }),
    [sidebarCollapsed, persist, toggleSidebar, sidebarLoaded],
  );

  return (
    <InventoryShellNavContext.Provider value={value}>{children}</InventoryShellNavContext.Provider>
  );
}

export function useInventoryShellNav(): InventoryShellNavContextValue {
  const ctx = useContext(InventoryShellNavContext);
  if (!ctx) {
    throw new Error('useInventoryShellNav must be used within InventoryShellNavProvider');
  }
  return ctx;
}

/** Optional hook for screens that work outside provider (returns sane defaults). */
export function useInventoryShellNavOptional(): InventoryShellNavContextValue | null {
  return useContext(InventoryShellNavContext);
}