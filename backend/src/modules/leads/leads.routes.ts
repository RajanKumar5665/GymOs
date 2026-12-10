import { Router, type Request, type Response } from 'express';
import {
  IdParam,
  LeadActivityInput,
  LeadConvertInput,
  LeadCreateInput,
  LeadListQuery,
  LeadUpdateInput,
} from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { leadsService } from './leads.service';

type Id = { id: string };

const controller = {
  async list(req: Request, res: Response) {
    const page = await leadsService.list(tenantCtx(req), q(req));
    ok(res, page.data, page.meta);
  },
  async get(req: Request, res: Response) {
    ok(res, await leadsService.get(tenantCtx(req), p<Id>(req).id));
  },
  async create(req: Request, res: Response) {
    created(res, await leadsService.create(tenantCtx(req), req.body));
  },
  async update(req: Request, res: Response) {
    ok(res, await leadsService.update(tenantCtx(req), p<Id>(req).id, req.body));
  },
  async addActivity(req: Request, res: Response) {
    created(res, await leadsService.addActivity(tenantCtx(req), p<Id>(req).id, req.body));
  },
  async convert(req: Request, res: Response) {
    const key = (req.headers['idempotency-key'] as string | undefined)?.slice(0, 100) ?? null;
    created(res, await leadsService.convert(tenantCtx(req), p<Id>(req).id, req.body.membership, key));
  },
};

export const leadsRouter = Router();
leadsRouter.use(requireStaff, requireModule('leads'));
leadsRouter.get('/', requirePermission('leads.read'), validate({ query: LeadListQuery }), controller.list);
leadsRouter.post('/', requirePermission('leads.write'), validate({ body: LeadCreateInput }), controller.create);
leadsRouter.get('/:id', requirePermission('leads.read'), validate({ params: IdParam }), controller.get);
leadsRouter.patch(
  '/:id',
  requirePermission('leads.write'),
  validate({ params: IdParam, body: LeadUpdateInput }),
  controller.update,
);
leadsRouter.post(
  '/:id/activities',
  requirePermission('leads.write'),
  validate({ params: IdParam, body: LeadActivityInput }),
  controller.addActivity,
);
leadsRouter.post(
  '/:id/convert',
  requirePermission('leads.write'),
  requirePermission('members.write'),
  validate({ params: IdParam, body: LeadConvertInput }),
  controller.convert,
);
