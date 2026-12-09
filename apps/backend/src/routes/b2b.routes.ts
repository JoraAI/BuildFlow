/**
 * B2B staff + buyer public routes (enterprise rename from ice-cream).
 * Staff: /api/inventory/b2b/* (alias /api/inventory/ice-cream/*)
 * Buyer public: /api/buyer/*
 */
import { Router } from 'express';
import * as ctrl from '../controllers/b2b.controller';
import { authenticateToken, requireRole } from '../middleware/auth';
import { authLimiter } from '../middleware/rateLimiter';
import { validate } from '../middleware/validate';
import { requireInventoryFeature } from '../middleware/module-gate';
import { authenticateBuyer } from '../middleware/buyer-auth';
import { Role } from '@buildflow/shared';
import {
  createRecipeSchema,
  updateRecipeSchema,
  createProductionBatchSchema,
  completeProductionBatchSchema,
  inviteBuyerSchema,
  regenerateBuyerInviteSchema,
  claimBuyerInviteSchema,
  previewBuyerInviteSchema,
  buyerUpdateProfileSchema,
  setB2bPublishedSchema,
  updateSalesShippingSchema,
  buyerLoginSchema,
  buyerSendOtpSchema,
  buyerPlaceOrderSchema,
  switchBuyerMembershipSchema,
  createCashBookEntrySchema,
} from '@buildflow/shared';

export const b2bStaffRouter = Router();
b2bStaffRouter.use(authenticateToken);

b2bStaffRouter.get(
  '/recipes',
  requireInventoryFeature('recipes'),
  ctrl.listRecipes,
);
b2bStaffRouter.post(
  '/recipes',
  requireInventoryFeature('recipes'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: createRecipeSchema }),
  ctrl.createRecipe,
);
b2bStaffRouter.patch(
  '/recipes/:id',
  requireInventoryFeature('recipes'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: updateRecipeSchema }),
  ctrl.updateRecipe,
);
b2bStaffRouter.delete(
  '/recipes/:id',
  requireInventoryFeature('recipes'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  ctrl.deleteRecipe,
);

b2bStaffRouter.get(
  '/production',
  requireInventoryFeature('production_batches'),
  ctrl.listProduction,
);
b2bStaffRouter.post(
  '/production',
  requireInventoryFeature('production_batches'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: createProductionBatchSchema }),
  ctrl.createProduction,
);
b2bStaffRouter.post(
  '/production/:id/complete',
  requireInventoryFeature('production_batches'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: completeProductionBatchSchema }),
  ctrl.completeProduction,
);
b2bStaffRouter.post(
  '/production/:id/cancel',
  requireInventoryFeature('production_batches'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  ctrl.cancelProduction,
);

b2bStaffRouter.get(
  '/buyers',
  requireInventoryFeature('b2b_buyer_app'),
  ctrl.listBuyers,
);
b2bStaffRouter.get(
  '/buyers/invites',
  requireInventoryFeature('b2b_buyer_app'),
  ctrl.listBuyerInvites,
);
b2bStaffRouter.post(
  '/buyers/invite',
  requireInventoryFeature('b2b_buyer_app'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: inviteBuyerSchema }),
  ctrl.inviteBuyer,
);
b2bStaffRouter.post(
  '/buyers/invites/:inviteId/regenerate',
  requireInventoryFeature('b2b_buyer_app'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: regenerateBuyerInviteSchema }),
  ctrl.regenerateBuyerInvite,
);
b2bStaffRouter.post(
  '/buyers/:buyerId/revoke',
  requireInventoryFeature('b2b_buyer_app'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  ctrl.revokeBuyer,
);
b2bStaffRouter.post(
  '/catalog/publish',
  requireInventoryFeature('b2b_buyer_app'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: setB2bPublishedSchema }),
  ctrl.setB2bPublished,
);

b2bStaffRouter.get(
  '/sales-dashboard',
  requireInventoryFeature('b2b_buyer_app'),
  ctrl.salesDashboard,
);
b2bStaffRouter.patch(
  '/sales-orders/:id/shipping',
  requireInventoryFeature('b2b_buyer_app'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: updateSalesShippingSchema }),
  ctrl.updateShipping,
);

// Legacy aliases — prefer /api/inventory/cash-book (all verticals).
b2bStaffRouter.get('/cash-book', requireInventoryFeature('cash_book'), ctrl.cashBookDay);
b2bStaffRouter.post(
  '/cash-book',
  requireInventoryFeature('cash_book'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  validate({ body: createCashBookEntrySchema }),
  ctrl.createCashBookEntry,
);
b2bStaffRouter.delete(
  '/cash-book/:id',
  requireInventoryFeature('cash_book'),
  requireRole(Role.OWNER, Role.INVENTORY_MANAGER),
  ctrl.deleteCashBookEntry,
);
b2bStaffRouter.get(
  '/daily-sales-summary',
  requireInventoryFeature('cash_book'),
  ctrl.dailySalesSummary,
);

export const buyerPublicRouter = Router();
buyerPublicRouter.post(
  '/auth/send-otp',
  authLimiter,
  validate({ body: buyerSendOtpSchema }),
  ctrl.buyerSendOtp,
);
buyerPublicRouter.post('/auth/login', authLimiter, validate({ body: buyerLoginSchema }), ctrl.buyerLogin);
buyerPublicRouter.post(
  '/auth/preview-invite',
  authLimiter,
  validate({ body: previewBuyerInviteSchema }),
  ctrl.buyerPreviewInvite,
);
buyerPublicRouter.post(
  '/auth/claim-invite',
  authLimiter,
  validate({ body: claimBuyerInviteSchema }),
  ctrl.buyerClaimInvite,
);

buyerPublicRouter.get('/catalog', authenticateBuyer, ctrl.buyerCatalog);
buyerPublicRouter.get('/profile', authenticateBuyer, ctrl.buyerProfile);
buyerPublicRouter.get('/memberships', authenticateBuyer, ctrl.buyerMemberships);
buyerPublicRouter.post(
  '/memberships/switch',
  authenticateBuyer,
  validate({ body: switchBuyerMembershipSchema }),
  ctrl.buyerSwitchMembership,
);
buyerPublicRouter.patch(
  '/profile',
  authenticateBuyer,
  validate({ body: buyerUpdateProfileSchema }),
  ctrl.buyerUpdateProfile,
);
buyerPublicRouter.post(
  '/orders',
  authenticateBuyer,
  validate({ body: buyerPlaceOrderSchema }),
  ctrl.buyerPlaceOrder,
);
buyerPublicRouter.get('/orders', authenticateBuyer, ctrl.buyerOrders);
buyerPublicRouter.get('/orders/:id', authenticateBuyer, ctrl.buyerOrderDetail);
