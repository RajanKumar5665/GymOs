import type { Request, Response } from 'express';
import { vendorCtx } from '../../lib/context';
import { created, ok, p, q } from '../../lib/http';
import { vendorService } from '../vendor/vendor.service';
import { onboardingService as service } from './onboarding.service';
import { paymentSetupService as payments } from './payment-setup.service';

const id = (req: Request) => p<{ id: string }>(req).id;

export const onboardingController = {
  async dashboard(_req: Request, res: Response) {
    ok(res, await service.dashboard());
  },
  async list(req: Request, res: Response) {
    const filter = q<{ q?: string; status?: string; limit: number; before?: string }>(req);
    const rows = await vendorService.listTenants({ ...filter, limit: filter.limit + 1 });
    const page = rows.slice(0, filter.limit);
    ok(
      res,
      page.map(({ ownerEmail: _email, ownerPhone: _phone, ownerName: _owner, ...item }) => item),
      { nextCursor: rows.length > filter.limit ? page.at(-1)?.id : null },
    );
  },
  async create(req: Request, res: Response) {
    created(res, await vendorService.createTenant(vendorCtx(req), req.body, req.body));
  },
  async update(req: Request, res: Response) {
    ok(res, await vendorService.updateTenant(vendorCtx(req), id(req), req.body));
  },
  async checklist(req: Request, res: Response) {
    ok(res, await service.checklist(id(req)));
  },
  async verifyDomain(req: Request, res: Response) {
    ok(res, await service.verifyDomain(vendorCtx(req), id(req)));
  },
  async manualCheck(req: Request, res: Response) {
    ok(res, await service.record(vendorCtx(req), id(req), req.body.code, req.body.evidence));
  },
  async status(req: Request, res: Response) {
    const ctx = vendorCtx(req);
    if ('revision' in req.body) return ok(res, await service.setStatus(ctx, id(req), req.body));
    ok(res, await vendorService.setStatus(ctx, id(req), req.body.status, req.body.reason));
  },
  async invite(req: Request, res: Response) {
    created(res, await vendorService.inviteOwner(vendorCtx(req), id(req)));
  },
  async owner(req: Request, res: Response) {
    ok(res, await vendorService.firstOwner(id(req)));
  },
  async saveOwner(req: Request, res: Response) {
    ok(res, await vendorService.updateFirstOwner(vendorCtx(req), id(req), req.body));
  },
  async modules(req: Request, res: Response) {
    ok(res, (await vendorService.getTenant(id(req))).modules);
  },
  async saveModules(req: Request, res: Response) {
    ok(res, await vendorService.setModuleOverrides(vendorCtx(req), id(req), req.body.overrides));
  },
  async payments(req: Request, res: Response) {
    ok(res, await payments.get(id(req)));
  },
  async savePayments(req: Request, res: Response) {
    ok(res, await payments.save(vendorCtx(req), id(req), req.body));
  },
  async testIntegration(req: Request, res: Response) {
    ok(res, await payments.test(vendorCtx(req), id(req)));
  },
};
