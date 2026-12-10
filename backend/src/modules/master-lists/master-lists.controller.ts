import type { Request, Response } from 'express';
import { tenantCtx, vendorCtx } from '../../lib/context';
import { ok, p } from '../../lib/http';
import { masterListsService as service } from './master-lists.service';

type List = { list: string };
type Value = List & { code: string };

export const masterListsController = {
  async lists(_req: Request, res: Response) {
    ok(res, await service.lists());
  },
  fixed(_req: Request, res: Response) {
    ok(res, service.fixed());
  },
  async templates(req: Request, res: Response) {
    ok(res, await service.templates(p<List>(req).list));
  },
  async saveTemplate(req: Request, res: Response) {
    const { list, code } = p<Value>(req);
    ok(res, await service.saveTemplate(vendorCtx(req), list, code, req.body));
  },
  async values(req: Request, res: Response) {
    ok(res, await service.values(tenantCtx(req), p<List>(req).list));
  },
  async saveValue(req: Request, res: Response) {
    const { list, code } = p<Value>(req);
    ok(res, await service.saveValue(tenantCtx(req), list, code, req.body));
  },
  async reorder(req: Request, res: Response) {
    ok(res, await service.reorder(tenantCtx(req), p<List>(req).list, req.body.codes));
  },
  async usage(req: Request, res: Response) {
    const { list, code } = p<Value>(req);
    ok(res, await service.usage(tenantCtx(req), list, code));
  },
  async tenantSync(req: Request, res: Response) {
    ok(res, await service.tenantSync(tenantCtx(req)));
  },
  async platformSync(req: Request, res: Response) {
    ok(res, await service.sync(vendorCtx(req), p<{ id: string }>(req).id));
  },
};
