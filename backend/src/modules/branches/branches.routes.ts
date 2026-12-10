import { Router, type Request, type Response } from 'express';
import { BranchInput, IdParam } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { branchesService } from './branches.service';

const controller = {
  async list(req: Request, res: Response) {
    ok(res, await branchesService.list(tenantCtx(req)));
  },
  async create(req: Request, res: Response) {
    created(res, await branchesService.create(tenantCtx(req), req.body));
  },
  async update(req: Request, res: Response) {
    ok(res, await branchesService.update(tenantCtx(req), p<{ id: string }>(req).id, req.body));
  },
};

export const branchesRouter = Router();
branchesRouter.use(requireStaff, requireModule('branches'));
branchesRouter.get('/', requirePermission('dashboard.read'), controller.list);
branchesRouter.post('/', requirePermission('branches.manage'), validate({ body: BranchInput }), controller.create);
branchesRouter.put(
  '/:id',
  requirePermission('branches.manage'),
  validate({ params: IdParam, body: BranchInput }),
  controller.update,
);
