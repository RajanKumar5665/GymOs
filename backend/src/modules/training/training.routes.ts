import { Router } from 'express';
import { IdParam, TrainerRateInput, TrainingBookingInput, TrainingBookingOutcome, TrainingPeriod } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireMember, requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { trainingService as service } from './training.service';

type Id = { id: string };
export const staffTrainingRouter = Router();
staffTrainingRouter.use(requireStaff, requireModule('training'), requirePermission('coaching.manage'));
staffTrainingRouter.get('/', validate({ query: TrainingPeriod }), async (req, res) => {
  ok(res, await service.diary(tenantCtx(req), q<TrainingPeriod>(req)));
});
staffTrainingRouter.post('/', validate({ body: TrainingBookingInput }), async (req, res) => {
  created(res, await service.book(tenantCtx(req), req.body));
});
staffTrainingRouter.post(
  '/:id/close',
  validate({ params: IdParam, body: TrainingBookingOutcome }),
  async (req, res) => {
    ok(res, await service.close(tenantCtx(req), p<Id>(req).id, req.body));
  },
);
// Pay is set by people who manage staff, never by trainers themselves.
staffTrainingRouter.put(
  '/trainers/:id/rate',
  requirePermission('staff.manage'),
  validate({ params: IdParam, body: TrainerRateInput }),
  async (req, res) => {
    ok(res, await service.setRate(tenantCtx(req), p<Id>(req).id, req.body.sessionPaise));
  },
);

export const memberTrainingRouter = Router();
memberTrainingRouter.get('/', requireMember, requireModule('training'), async (req, res) => {
  ok(res, await service.mine(tenantCtx(req)));
});
