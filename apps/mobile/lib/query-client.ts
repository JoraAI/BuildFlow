/**
 * Shared React Query client (used by QueryProvider and auth session resets).
 */
import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
      networkMode: 'offlineFirst',
    },
    mutations: {
      retry: 0,
      // Web/local: offlineFirst can leave payment mutations pending forever (spinner on Confirm).
      networkMode: 'always',
    },
  },
});
