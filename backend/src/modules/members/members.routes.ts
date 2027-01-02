import { Router, type Request, type Response } from 'express';
import { IdParam, MemberCreateInput, MemberImportInput, MemberListQuery, MemberUpdateInput } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { masterListsService } from '../master-lists/master-lists.service';
import { importMembers } from './member-import.service';
import { membersService } from './members.service';

type Id = { id: string };

const controller = {
  async list(req: Request, res: Response) {
    const page = await membersService.list(tenantCtx(req), q(req));
    ok(res, page.data, page.meta);
  },
  async get(req: Request, res: Response) {
    ok(res, await membersService.get(tenantCtx(req), p<Id>(req).id));
  },
  async create(req: Request, res: Response) {
    created(res, await membersService.create(tenantCtx(req), req.body));
  },
  async update(req: Request, res: Response) {
    ok(res, await membersService.update(tenantCtx(req), p<Id>(req).id, req.body));
  },
  async archive(req: Request, res: Response) {
    ok(res, await membersService.setStatus(tenantCtx(req), p<Id>(req).id, 'ARCHIVED'));
  },
  async activate(req: Request, res: Response) {
    ok(res, await membersService.setStatus(tenantCtx(req), p<Id>(req).id, 'ACTIVE'));
  },
};

export const membersRouter = Router();
membersRouter.use(requireStaff, requireModule('members'));
membersRouter.get('/sources', requirePermission('members.read'), async (req, res) => {
  ok(res, await masterListsService.values(tenantCtx(req), 'MEMBER_SOURCE'));
});
membersRouter.get('/', requirePermission('members.read'), validate({ query: MemberListQuery }), controller.list);
membersRouter.get(
  '/export',
  requireModule('data_io'),
  requirePermission('members.read'),
  requirePermission('data.export'),
  validate({ query: MemberListQuery }),
  controller.list,
);
membersRouter.post('/', requirePermission('members.write'), validate({ body: MemberCreateInput }), controller.create);
membersRouter.post(
  '/import',
  requireModule('data_io'),
  requirePermission('members.write'),
  requirePermission('data.import'),
  validate({ body: MemberImportInput }),
  async (req, res) => {
    created(res, await importMembers(tenantCtx(req), req.body));
  },
);
membersRouter.get('/:id', requirePermission('members.read'), validate({ params: IdParam }), controller.get);
membersRouter.patch(
  '/:id',
  requirePermission('members.write'),
  validate({ params: IdParam, body: MemberUpdateInput }),
  controller.update,
);
membersRouter.post(
  '/:id/archive',
  requirePermission('members.delete'),
  validate({ params: IdParam }),
  controller.archive,
);
/** Approve an app enrollment or restore an archived member. */
membersRouter.post(
  '/:id/activate',
  requirePermission('members.write'),
  validate({ params: IdParam }),
  controller.activate,
);
