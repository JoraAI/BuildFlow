import { Router } from 'express';
import { z } from 'zod';
import { Role } from '@buildflow/shared';
import {
  productAliasDashboardQuerySchema,
  productAliasIdParamsSchema,
  productAliasLearningQuerySchema,
  productAliasListQuerySchema,
  productAliasPatchBodySchema,
  productAliasPromoteBodySchema,
  productAliasUpsertBodySchema,
} from '@buildflow/shared';
import { authenticateToken, requireRole } from '../middleware/auth';
import { requireInventoryFeature } from '../middleware/module-gate';
import { requirePermission } from '../middleware/permission';
import { validate } from '../middleware/validate';
import * as ctrl from '../controllers/product-alias.controller';

const zCustomerParams = z.object({ customerId: z.string().uuid() });
const zResourceParams = z.object({ resourceId: z.string().uuid() });

export const productAliasRouter = Router();

productAliasRouter.use(authenticateToken);
productAliasRouter.use(requireInventoryFeature('stock_adjustments'));

const manager = requireRole(Role.OWNER, Role.INVENTORY_MANAGER);

productAliasRouter.get(
  '/dashboard',
  manager,
  requirePermission('product_alias.view'),
  validate({ query: productAliasDashboardQuerySchema }),
  ctrl.dashboard,
);

productAliasRouter.get(
  '/',
  manager,
  requirePermission('product_alias.view'),
  validate({ query: productAliasListQuerySchema }),
  ctrl.listGet,
);

productAliasRouter.get(
  '/learning',
  manager,
  requirePermission('product_alias.view'),
  validate({ query: productAliasLearningQuerySchema }),
  ctrl.learning,
);

productAliasRouter.get('/conflicts', manager, requirePermission('product_alias.view'), ctrl.conflicts);

productAliasRouter.get(
  '/customers/:customerId',
  manager,
  requirePermission('product_alias.view'),
  validate({ params: zCustomerParams }),
  ctrl.customerInsights,
);

productAliasRouter.get(
  '/master/:resourceId',
  manager,
  requirePermission('product_alias.view'),
  validate({ params: zResourceParams }),
  ctrl.masterSkuInsights,
);

productAliasRouter.post(
  '/',
  manager,
  requirePermission('product_alias.manage'),
  validate({ body: productAliasUpsertBodySchema }),
  ctrl.create,
);

productAliasRouter.patch(
  '/:id',
  manager,
  requirePermission('product_alias.manage'),
  validate({ params: productAliasIdParamsSchema, body: productAliasPatchBodySchema }),
  ctrl.patch,
);

productAliasRouter.post(
  '/:id/approve',
  manager,
  requirePermission('product_alias.approve'),
  validate({ params: productAliasIdParamsSchema }),
  ctrl.approve,
);

productAliasRouter.post(
  '/promote',
  manager,
  requirePermission('product_alias.approve'),
  validate({ body: productAliasPromoteBodySchema }),
  ctrl.promote,
);