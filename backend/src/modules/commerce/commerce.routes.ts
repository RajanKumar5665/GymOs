import { Router } from 'express';
import { z } from 'zod';
import { IdParam, PosCheckout, ProductInput, ProductStatus, StockAdjustment, uuid } from '@gymos/shared';
import { tenantCtx } from '../../lib/context';
import { created, ok, p, q, validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff } from '../../middleware/auth';
import { commerceService as service } from './commerce.service';

const Query = z.object({ branchId: uuid, search: z.string().trim().max(100).default('') });
type Filter = z.infer<typeof Query>;

export const inventoryRouter = Router();
inventoryRouter.use(requireStaff, requireModule('inventory'), requirePermission('inventory.manage'));
inventoryRouter.get('/products', validate({ query: Query }), async (req, res) => {
  const { branchId, search } = q<Filter>(req);
  ok(res, await service.list(tenantCtx(req), branchId, false, search));
});
inventoryRouter.post('/products', validate({ body: ProductInput }), async (req, res) => {
  created(res, await service.saveProduct(tenantCtx(req), req.body));
});
inventoryRouter.put('/products/:id', validate({ params: IdParam, body: ProductInput }), async (req, res) => {
  ok(res, await service.saveProduct(tenantCtx(req), req.body, p<{ id: string }>(req).id));
});
inventoryRouter.put('/products/:id/status', validate({ params: IdParam, body: ProductStatus }), async (req, res) => {
  ok(res, await service.status(tenantCtx(req), p<{ id: string }>(req).id, req.body.active));
});
inventoryRouter.get('/movements', validate({ query: Query }), async (req, res) => {
  ok(res, await service.movements(tenantCtx(req), q<Filter>(req).branchId));
});
inventoryRouter.post('/adjustments', validate({ body: StockAdjustment }), async (req, res) => {
  created(res, await service.adjust(tenantCtx(req), req.body));
});

export const posRouter = Router();
posRouter.use(
  requireStaff,
  requireModule('pos'),
  requireModule('inventory'),
  requireModule('billing'),
  requirePermission('pos.sell'),
  requirePermission('payments.collect'),
);
posRouter.get('/products', validate({ query: Query }), async (req, res) => {
  const { branchId, search } = q<Filter>(req);
  ok(res, await service.list(tenantCtx(req), branchId, true, search));
});
posRouter.post('/checkout', validate({ body: PosCheckout }), async (req, res) => {
  created(res, await service.checkout(tenantCtx(req), req.body));
});
