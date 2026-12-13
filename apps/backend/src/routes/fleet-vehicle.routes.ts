import { Router } from 'express';
import { authenticateToken, requireRole } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { requireInventoryFeature } from '../middleware/module-gate';
import { Role, createFleetVehicleSchema, updateFleetVehicleSchema, idSchema } from '@buildflow/shared';
import { z } from 'zod';
import * as fleetController from '../controllers/fleet-vehicle.controller';

export const fleetVehicleRouter = Router();

fleetVehicleRouter.use(authenticateToken);
fleetVehicleRouter.use(requireInventoryFeature('sales_orders'));

const canManage = requireRole(Role.OWNER, Role.INVENTORY_MANAGER);
const idParams = z.object({ id: idSchema });

fleetVehicleRouter.get('/', fleetController.listFleetVehicles);
fleetVehicleRouter.post(
  '/',
  canManage,
  validate({ body: createFleetVehicleSchema }),
  fleetController.createFleetVehicle,
);
fleetVehicleRouter.patch(
  '/:id',
  canManage,
  validate({ params: idParams, body: updateFleetVehicleSchema }),
  fleetController.updateFleetVehicle,
);