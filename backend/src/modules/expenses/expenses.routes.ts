import { Router } from 'express';
import { ExpenseInput, ExpensePeriod, ExpenseVoidInput, IdParam } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { expensesService as service } from './expenses.service';

export const expensesRouter = Router();
expensesRouter.use(requireStaff, requireModule('expenses'), requirePermission('expenses.manage'));
expensesRouter.get('/', validate({ query: ExpensePeriod }), async (req, res) => {
  ok(res, await service.list(tenantCtx(req), q<ExpensePeriod>(req)));
});
expensesRouter.post('/', validate({ body: ExpenseInput }), async (req, res) => {
  created(res, await service.create(tenantCtx(req), req.body));
});
expensesRouter.post('/:id/void', validate({ params: IdParam, body: ExpenseVoidInput }), async (req, res) => {
  await service.void(tenantCtx(req), p<{ id: string }>(req).id, req.body.reason);
  ok(res, { voided: true });
});
