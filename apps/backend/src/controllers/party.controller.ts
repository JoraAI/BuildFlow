/**
 * BuildFlow - Party master controller (INVENTORY_HORIZONTAL_PLATFORM Phase 1.1).
 * Thin request handlers for Customer (AR) + Vendor (AP) CRUD.
 */
import { NextFunction, Request, Response } from 'express';
import * as partyService from '../services/party.service';
import * as financeService from '../services/finance.service';
import { ok, created, okList, buildMeta } from '../utils/response';

export async function listCustomers(req: Request, res: Response, next: NextFunction) {
  try {
    const companyId = req.user!.companyId;
    const q = req.query as { search?: string; active?: string; page?: number; limit?: number };
    if (q.page != null) {
      const result = await partyService.listCustomersPaginated(companyId, {
        search: q.search,
        active: q.active,
        page: Number(q.page) || 1,
        limit: Number(q.limit) || 20,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    ok(res, await partyService.listCustomers(companyId, q));
  } catch (err) {
    next(err);
  }
}

export async function getCustomer(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await partyService.getCustomer(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function createCustomer(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await partyService.createCustomer(req.user!.companyId, req.body));
  } catch (err) {
    next(err);
  }
}

export async function updateCustomer(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await partyService.updateCustomer(req.user!.companyId, req.params.id, req.body));
  } catch (err) {
    next(err);
  }
}

export async function deleteCustomer(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await partyService.deleteCustomer(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function listVendors(req: Request, res: Response, next: NextFunction) {
  try {
    const companyId = req.user!.companyId;
    const q = req.query as { search?: string; active?: string; page?: number; limit?: number };
    if (q.page != null) {
      const result = await partyService.listVendorsPaginated(companyId, {
        search: q.search,
        active: q.active,
        page: Number(q.page) || 1,
        limit: Number(q.limit) || 20,
      });
      return okList(res, result.rows, buildMeta(result.page, result.limit, result.total));
    }
    ok(res, await partyService.listVendors(companyId, q));
  } catch (err) {
    next(err);
  }
}

export async function getVendor(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await partyService.getVendor(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

/* INVENTORY_HORIZONTAL_PLATFORM (Phase 5.3): party ledgers. */
export async function getCustomerLedger(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await financeService.getCustomerLedger(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function getVendorLedger(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await financeService.getVendorLedger(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}

export async function createVendor(req: Request, res: Response, next: NextFunction) {
  try {
    created(res, await partyService.createVendor(req.user!.companyId, req.body));
  } catch (err) {
    next(err);
  }
}

export async function updateVendor(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await partyService.updateVendor(req.user!.companyId, req.params.id, req.body));
  } catch (err) {
    next(err);
  }
}

export async function deleteVendor(req: Request, res: Response, next: NextFunction) {
  try {
    ok(res, await partyService.deleteVendor(req.user!.companyId, req.params.id));
  } catch (err) {
    next(err);
  }
}
