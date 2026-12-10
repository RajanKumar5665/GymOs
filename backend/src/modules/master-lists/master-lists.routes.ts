import { IdParam } from '@gymos/shared';
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../lib/http';
import { requireModule, requirePermission, requireStaff, requireVendor } from '../../middleware/auth';
import { masterListsController as c } from './master-lists.controller';

const code = z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/);
const List = z.object({ list: code });
const Value = List.extend({ code });
const ValueInput = z.strictObject({
  labels: z.strictObject({ en: z.string().trim().min(1).max(120), hi: z.string().trim().min(1).max(120).optional() }),
  sortOrder: z.number().int().min(0).max(100_000).default(100),
  active: z.boolean().default(true),
  metadata: z.record(z.string().max(50), z.union([z.string().max(250), z.number(), z.boolean(), z.null()])).default({}),
});
const Reorder = z.object({
  codes: z
    .array(code)
    .min(1)
    .max(500)
    .refine((codes) => new Set(codes).size === codes.length),
});

export const masterListRouter = Router();
const canView = requirePermission('settings.manage', 'members.read');
const canEdit = requirePermission('settings.manage');
const enabled = requireModule('settings');
masterListRouter.get('/', requireStaff, enabled, canView, c.lists);
masterListRouter.get('/fixed', requireStaff, enabled, canView, c.fixed);
masterListRouter.post('/sync', requireStaff, enabled, canEdit, c.tenantSync);
masterListRouter.get('/:list/values', requireStaff, enabled, canView, validate({ params: List }), c.values);
masterListRouter.put(
  '/:list/values/:code',
  requireStaff,
  enabled,
  canEdit,
  validate({ params: Value, body: ValueInput }),
  c.saveValue,
);
masterListRouter.get('/:list/values/:code/usage', requireStaff, enabled, canView, validate({ params: Value }), c.usage);
masterListRouter.post(
  '/:list/reorder',
  requireStaff,
  enabled,
  canEdit,
  validate({ params: List, body: Reorder }),
  c.reorder,
);

export const masterTemplateRouter = Router();
masterTemplateRouter.get('/master-templates', requireVendor(), c.lists);
masterTemplateRouter.get('/master-templates/:list/values', requireVendor(), validate({ params: List }), c.templates);
masterTemplateRouter.put(
  '/master-templates/:list/values/:code',
  requireVendor('SUPER_ADMIN'),
  validate({ params: Value, body: ValueInput }),
  c.saveTemplate,
);
masterTemplateRouter.post(
  '/tenants/:id/master-lists/sync',
  requireVendor('SUPER_ADMIN', 'SUPPORT'),
  validate({ params: IdParam }),
  c.platformSync,
);
