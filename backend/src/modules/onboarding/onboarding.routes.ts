import {
  email,
  IdParam,
  ModuleOverridesInput,
  phone,
  SetTenantStatusInput,
  TENANT_LIFECYCLES,
  TENANT_STATUSES,
  TenantOnboardingInput,
  UpdateTenantInput,
  uuid,
} from '@gymos/shared';
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../lib/http';
import { requireVendor } from '../../middleware/auth';
import { onboardingController as c } from './onboarding.controller';

const list = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum([...TENANT_LIFECYCLES, ...TENANT_STATUSES]).optional(),
  before: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const status = z
  .object({
    status: z.enum(TENANT_LIFECYCLES),
    revision: z.number().int().nonnegative(),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .refine((input) => input.status !== 'PAUSED' || !!input.reason, {
    path: ['reason'],
    message: 'Enter a pause reason',
  });
const manual = z.object({ code: z.enum(['RESTORE', 'HANDOVER']), evidence: z.string().trim().min(5).max(500) });
const paymentSettings = z.strictObject({
  enabled: z.boolean(),
  credentials: z
    .strictObject({
      keyId: z
        .string()
        .trim()
        .regex(/^rzp_(test|live)_[a-zA-Z0-9]{5,80}$/),
      keySecret: z.string().min(8).max(120),
      webhookSecret: z.string().min(16).max(160).optional(),
    })
    .optional(),
});
const read = requireVendor();
const operator = requireVendor('SUPER_ADMIN', 'SUPPORT');
const admin = requireVendor('SUPER_ADMIN');

export const onboardingRouter = Router();
onboardingRouter.get('/dashboard', read, c.dashboard);
onboardingRouter.get('/tenants', read, validate({ query: list }), c.list);
onboardingRouter.post('/tenants', operator, validate({ body: TenantOnboardingInput }), c.create);
onboardingRouter.patch('/tenants/:id', operator, validate({ params: IdParam, body: UpdateTenantInput }), c.update);
onboardingRouter.get('/tenants/:id/go-live', read, validate({ params: IdParam }), c.checklist);
onboardingRouter.post('/tenants/:id/go-live/refresh', read, validate({ params: IdParam }), c.checklist);
onboardingRouter.post(
  '/tenants/:id/go-live/checks',
  operator,
  validate({ params: IdParam, body: manual }),
  c.manualCheck,
);
onboardingRouter.post(
  '/tenants/:id/status',
  admin,
  validate({ params: IdParam, body: z.union([status, SetTenantStatusInput]) }),
  c.status,
);
onboardingRouter.get('/tenants/:id/sites', read, validate({ params: IdParam }), c.checklist);
onboardingRouter.post('/tenants/:id/sites/verify', operator, validate({ params: IdParam }), c.verifyDomain);
onboardingRouter.get('/tenants/:id/modules', read, validate({ params: IdParam }), c.modules);
onboardingRouter.put(
  '/tenants/:id/modules',
  operator,
  validate({ params: IdParam, body: ModuleOverridesInput }),
  c.saveModules,
);
onboardingRouter.post('/tenants/:id/super-admin/invitation', operator, validate({ params: IdParam }), c.invite);
onboardingRouter.get('/tenants/:id/super-admin', operator, validate({ params: IdParam }), c.owner);
onboardingRouter.put(
  '/tenants/:id/super-admin',
  operator,
  validate({
    params: IdParam,
    body: z.strictObject({
      fullName: z.string().trim().min(2).max(120),
      email,
      phone: phone.optional(),
    }),
  }),
  c.saveOwner,
);
onboardingRouter.get('/tenants/:id/payments', read, validate({ params: IdParam }), c.payments);
onboardingRouter.put(
  '/tenants/:id/payments',
  operator,
  validate({ params: IdParam, body: paymentSettings }),
  c.savePayments,
);
onboardingRouter.post(
  '/tenants/:id/integration/test',
  operator,
  validate({ params: IdParam, body: z.strictObject({ provider: z.literal('RAZORPAY') }) }),
  c.testIntegration,
);
