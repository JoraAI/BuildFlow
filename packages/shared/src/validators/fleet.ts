import { z } from 'zod';

export const fleetVehicleOwnershipSchema = z.enum(['OWN', 'HIRED_STANDING']);

export const createFleetVehicleSchema = z.object({
  registrationNumber: z.string().min(2).max(30),
  displayName: z.string().max(80).optional(),
  ownership: fleetVehicleOwnershipSchema.default('OWN'),
  defaultDriverName: z.string().max(100).nullable().optional(),
  transporterName: z.string().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type CreateFleetVehicleInput = z.infer<typeof createFleetVehicleSchema>;

export const updateFleetVehicleSchema = createFleetVehicleSchema.partial();
export type UpdateFleetVehicleInput = z.infer<typeof updateFleetVehicleSchema>;