import type { Request, Response } from 'express';
import { vendorCtx } from '../../lib/context';
import { created, ok, p } from '../../lib/http';
import { residencyService } from './residency.service';

export const residencyController = {
  async get(req: Request, res: Response) {
    ok(res, await residencyService.get(p<{ id: string }>(req).id));
  },
  async test(req: Request, res: Response) {
    ok(res, await residencyService.test(p<{ id: string }>(req).id, req.body.profile, vendorCtx(req)));
  },
  async register(req: Request, res: Response) {
    created(res, await residencyService.register(p<{ id: string }>(req).id, req.body, vendorCtx(req)));
  },
  async move(req: Request, res: Response) {
    const operation = await residencyService.request(p<{ id: string }>(req).id, req.body, vendorCtx(req));
    res.status(202).json({ data: operation });
  },
  async poll(req: Request, res: Response) {
    const { id, moveId } = p<{ id: string; moveId: string }>(req);
    ok(res, await residencyService.move(id, moveId));
  },
};
