import { IdParam, uuid } from '@gymos/shared';
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../lib/http';
import { requireVendor } from '../../middleware/auth';
import { residencyController as c } from './residency.controller';

const path = '/tenants/:id/residency';
const profile = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);
const Move = z
  .strictObject({
    mode: z.enum(['SHARED', 'DEDICATED']),
    profile: profile.optional(),
    confirmHostname: z.string().trim().toLowerCase().min(1).max(253),
    reason: z.string().trim().min(3).max(500),
    repair: z.boolean().default(false),
  })
  .refine((input) => (input.mode === 'DEDICATED' ? !!input.profile : !input.profile), { path: ['profile'] });

export const residencyRouter = Router();
residencyRouter.post(
  path + '/connections',
  requireVendor('SUPER_ADMIN'),
  validate({
    params: IdParam,
    body: z.strictObject({
      label: z
        .string()
        .trim()
        .min(2)
        .max(80)
        .regex(/^[\p{L}\p{N} ._-]+$/u),
      databaseUrl: z.string().trim().min(15).max(2048),
    }),
  }),
  c.register,
);
residencyRouter.get(path, requireVendor(), validate({ params: IdParam }), c.get);
residencyRouter.get(path + '/:moveId', requireVendor(), validate({ params: IdParam.extend({ moveId: uuid }) }), c.poll);
residencyRouter.post(
  path + '/test-connection',
  requireVendor('SUPER_ADMIN'),
  validate({ params: IdParam, body: z.strictObject({ profile }) }),
  c.test,
);
residencyRouter.post(path + '/move', requireVendor('SUPER_ADMIN'), validate({ params: IdParam, body: Move }), c.move);
