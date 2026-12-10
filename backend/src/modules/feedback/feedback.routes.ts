import { Router } from 'express';
import { FeedbackInput } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { ok, validate } from '../../lib/http';
import { requireMember, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { feedbackService as service } from './feedback.service';

export const staffFeedbackRouter = Router();
staffFeedbackRouter.get(
  '/',
  requireStaff,
  requireModule('feedback'),
  requirePermission('feedback.read'),
  async (req, res) => {
    ok(res, await service.summary(tenantCtx(req)));
  },
);

export const memberFeedbackRouter = Router();
memberFeedbackRouter.use(requireMember, requireModule('feedback'));
memberFeedbackRouter.get('/', async (req, res) => ok(res, await service.mine(tenantCtx(req), req.user!.memberId!)));
memberFeedbackRouter.put('/', validate({ body: FeedbackInput }), async (req, res) => {
  ok(res, await service.save(tenantCtx(req), req.user!.memberId!, req.body));
});
