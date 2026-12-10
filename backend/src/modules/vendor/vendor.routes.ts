import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ChangePlanInput,
  CreateTenantInput,
  IdParam,
  ModuleOverridesInput,
  SetTenantStatusInput,
  TENANT_STATUSES,
  UpdateTenantInput,
  uuid,
} from '@gymos/shared';
import { vendorCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireVendor } from '../../middleware/auth';
import { vendorService } from './vendor.service';

type Id = { id: string };
const admin = requireVendor('SUPER_ADMIN');
const anyVendor = requireVendor();

export const vendorRouter = Router();

vendorRouter.get('/stats', anyVendor, async (_req: Request, res: Response) => ok(res, await vendorService.stats()));
vendorRouter.get('/plans', anyVendor, async (_req: Request, res: Response) => ok(res, await vendorService.plans()));

vendorRouter.get(
  '/tenants',
  anyVendor,
  validate({ query: z.object({ q: z.string().max(100).optional(), status: z.enum(TENANT_STATUSES).optional() }) }),
  async (req: Request, res: Response) => ok(res, await vendorService.listTenants(q(req))),
);
vendorRouter.post('/tenants', admin, validate({ body: CreateTenantInput }), async (req: Request, res: Response) => {
  created(res, await vendorService.createTenant(vendorCtx(req), req.body));
});
vendorRouter.get('/tenants/:id', anyVendor, validate({ params: IdParam }), async (req: Request, res: Response) => {
  ok(res, await vendorService.getTenant(p<Id>(req).id));
});
vendorRouter.patch(
  '/tenants/:id',
  admin,
  validate({ params: IdParam, body: UpdateTenantInput }),
  async (req: Request, res: Response) => {
    ok(res, await vendorService.updateTenant(vendorCtx(req), p<Id>(req).id, req.body));
  },
);
vendorRouter.post(
  '/tenants/:id/status',
  admin,
  validate({ params: IdParam, body: SetTenantStatusInput }),
  async (req: Request, res: Response) => {
    ok(res, await vendorService.setStatus(vendorCtx(req), p<Id>(req).id, req.body.status, req.body.reason));
  },
);
vendorRouter.post(
  '/tenants/:id/provisioning/retry',
  admin,
  validate({ params: IdParam }),
  async (req: Request, res: Response) => {
    ok(res, await vendorService.retryProvisioning(vendorCtx(req), p<Id>(req).id));
  },
);
vendorRouter.post(
  '/tenants/:id/owner-invitations',
  requireVendor('SUPER_ADMIN', 'SUPPORT'),
  validate({ params: IdParam }),
  async (req: Request, res: Response) => {
    created(res, await vendorService.inviteOwner(vendorCtx(req), p<Id>(req).id));
  },
);
vendorRouter.put(
  '/tenants/:id/module-overrides',
  admin,
  validate({ params: IdParam, body: ModuleOverridesInput }),
  async (req: Request, res: Response) => {
    ok(res, await vendorService.setModuleOverrides(vendorCtx(req), p<Id>(req).id, req.body.overrides));
  },
);
vendorRouter.put(
  '/tenants/:id/subscription',
  requireVendor('SUPER_ADMIN', 'FINANCE'),
  validate({ params: IdParam, body: ChangePlanInput }),
  async (req: Request, res: Response) => {
    ok(res, await vendorService.changePlan(vendorCtx(req), p<Id>(req).id, req.body.planCode));
  },
);
vendorRouter.get(
  '/audit-logs',
  anyVendor,
  validate({
    query: z.object({
      tenantId: uuid.optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      before: z.coerce.number().int().optional(),
    }),
  }),
  async (req: Request, res: Response) => ok(res, await vendorService.auditLogs(q(req))),
);
