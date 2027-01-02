import { Router } from 'express';
import { ClassAttendanceInput, ClassInput, ClassListQuery, IdParam } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireMember, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { classesService as service } from './classes.service';

type Id = { id: string };
export const staffClassesRouter = Router();
staffClassesRouter.use(requireStaff, requireModule('classes'), requirePermission('classes.manage'));
staffClassesRouter.get('/', validate({ query: ClassListQuery }), async (req, res) => {
  ok(res, await service.list(tenantCtx(req), q<ClassListQuery>(req).view === 'past'));
});
staffClassesRouter.put(
  '/:id/attendance',
  validate({ params: IdParam, body: ClassAttendanceInput }),
  async (req, res) => {
    await service.mark(tenantCtx(req), p<Id>(req).id, req.body.memberId, req.body.attendance);
    ok(res, { saved: true });
  },
);
staffClassesRouter.get('/:id/roster', validate({ params: IdParam }), async (req, res) => {
  ok(res, await service.roster(tenantCtx(req), p<Id>(req).id));
});
staffClassesRouter.post('/', validate({ body: ClassInput }), async (req, res) => {
  created(res, await service.create(tenantCtx(req), req.body));
});
staffClassesRouter.post('/:id/cancel', validate({ params: IdParam }), async (req, res) => {
  await service.cancel(tenantCtx(req), p<Id>(req).id);
  ok(res, { cancelled: true });
});

export const memberClassesRouter = Router();
memberClassesRouter.use(requireMember, requireModule('classes'));
memberClassesRouter.get('/', async (req, res) => ok(res, await service.list(tenantCtx(req))));
memberClassesRouter.post('/:id/book', validate({ params: IdParam }), async (req, res) => {
  ok(res, await service.book(tenantCtx(req), p<Id>(req).id, req.user!.memberId!));
});
memberClassesRouter.delete('/:id/book', validate({ params: IdParam }), async (req, res) => {
  await service.leave(tenantCtx(req), p<Id>(req).id, req.user!.memberId!);
  ok(res, { removed: true });
});
