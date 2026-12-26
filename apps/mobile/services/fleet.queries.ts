import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';

export interface FleetVehicle {
  id: string;
  registrationNumber: string;
  displayName?: string | null;
  ownership: 'OWN' | 'HIRED_STANDING';
  defaultDriverName?: string | null;
  transporterName?: string | null;
  isActive: boolean;
}

const fleetKeys = {
  all: ['fleet-vehicles'] as const,
};

export function useFleetVehicles(
  activeOnly = true,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: [...fleetKeys.all, activeOnly ? 'active' : 'all'],
    queryFn: () =>
      apiFetch<FleetVehicle[]>(`/inventory/fleet-vehicles${activeOnly ? '' : '?active=0'}`),
    staleTime: 60_000,
    enabled: options?.enabled ?? true,
  });
}

export function useCreateFleetVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      registrationNumber: string;
      displayName?: string;
      ownership?: 'OWN' | 'HIRED_STANDING';
      defaultDriverName?: string | null;
      transporterName?: string | null;
    }) =>
      apiFetch<FleetVehicle>('/inventory/fleet-vehicles', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: fleetKeys.all }),
  });
}

export function useUpdateFleetVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string } & Partial<FleetVehicle>) =>
      apiFetch<FleetVehicle>(`/inventory/fleet-vehicles/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: fleetKeys.all }),
  });
}