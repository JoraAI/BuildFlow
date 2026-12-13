import type { Request, Response, NextFunction } from 'express';
import * as fleetService from '../services/fleet-vehicle.service';
import { created, ok } from '../utils/response';

export async function listFleetVehicles(req: Request, res: Response, next: NextFunction) {
  try {
    const activeOnly = req.query.active !== '0';
    ok(res, await fleetService.listFleetVehicles(req.user!.companyId, { activeOnly }));
  } catch (err) {
    next(err);
  }
}

export async function createFleetVehicle(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await fleetService.createFleetVehicle(req.user!.companyId, req.body));
  } catch (err) {
    next(err);
  }
}

export async function updateFleetVehicle(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await fleetService.updateFleetVehicle(req.user!.companyId, req.params.id!, req.body));
  } catch (err) {
    next(err);
  }
}