/**
 * Company fleet registry (enterprise IM dispatch).
 */
import { randomUUID } from 'crypto';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';
import type { CreateFleetVehicleInput, UpdateFleetVehicleInput } from '@buildflow/shared';

export async function listFleetVehicles(companyId: string, opts?: { activeOnly?: boolean }) {
  return prisma.fleetVehicle.findMany({
    where: {
      companyId,
      ...(opts?.activeOnly ? { isActive: true } : {}),
    },
    orderBy: [{ isActive: 'desc' }, { registrationNumber: 'asc' }],
  });
}

export async function createFleetVehicle(
  companyId: string,
  input: CreateFleetVehicleInput,
) {
  const registrationNumber = input.registrationNumber.trim().toUpperCase();
  const existing = await prisma.fleetVehicle.findFirst({
    where: { companyId, registrationNumber },
  });
  if (existing) {
    throw ApiError.badRequest(`Vehicle ${registrationNumber} is already in your fleet`);
  }
  return prisma.fleetVehicle.create({
    data: {
      id: randomUUID(),
      companyId,
      registrationNumber,
      displayName: input.displayName?.trim() || null,
      ownership: input.ownership ?? 'OWN',
      defaultDriverName: input.defaultDriverName?.trim() || null,
      transporterName: input.transporterName?.trim() || null,
      isActive: input.isActive ?? true,
      updatedAt: new Date(),
    },
  });
}

export async function updateFleetVehicle(
  companyId: string,
  id: string,
  input: UpdateFleetVehicleInput,
) {
  const row = await prisma.fleetVehicle.findFirst({ where: { id, companyId } });
  if (!row) throw ApiError.notFound('Fleet vehicle not found');
  const registrationNumber = input.registrationNumber?.trim().toUpperCase();
  if (registrationNumber && registrationNumber !== row.registrationNumber) {
    const clash = await prisma.fleetVehicle.findFirst({
      where: { companyId, registrationNumber, id: { not: id } },
    });
    if (clash) throw ApiError.badRequest(`Vehicle ${registrationNumber} is already in your fleet`);
  }
  return prisma.fleetVehicle.update({
    where: { id },
    data: {
      ...(registrationNumber ? { registrationNumber } : {}),
      ...(input.displayName !== undefined ? { displayName: input.displayName?.trim() || null } : {}),
      ...(input.ownership !== undefined ? { ownership: input.ownership } : {}),
      ...(input.defaultDriverName !== undefined
        ? { defaultDriverName: input.defaultDriverName?.trim() || null }
        : {}),
      ...(input.transporterName !== undefined
        ? { transporterName: input.transporterName?.trim() || null }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedAt: new Date(),
    },
  });
}

export async function assertFleetVehicleForCompany(companyId: string, fleetVehicleId: string) {
  const v = await prisma.fleetVehicle.findFirst({
    where: { id: fleetVehicleId, companyId, isActive: true },
  });
  if (!v) throw ApiError.badRequest('Fleet vehicle not found or inactive');
  return v;
}