import { platformDb, withVendor, withTenant, type Db } from '../../db/sql';
import type { TenantCtx, VendorCtx } from '../../lib/context';
import { AppError, notFound } from '../../lib/errors';
import { audit } from '../platform/audit.repo';
import { masterListsRepo, type MasterValueInput } from './master-lists.repo';

async function assertList(db: Db, list: string, code?: string) {
  const definition = await masterListsRepo.definition(db, list);
  if (!definition) throw notFound('Master list');
  if (code && definition.engineBacked && !(await masterListsRepo.isEngineCode(db, list, code))) {
    throw new AppError('VALIDATION_FAILED', 'This list uses codes defined by GymOS');
  }
}

const fixed = {
  membership: ['UPCOMING', 'ACTIVE', 'FROZEN', 'EXPIRED', 'CANCELLED'],
  invoice: ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'],
  lead: ['NEW', 'CONTACTED', 'TRIAL', 'WON', 'LOST'],
};

function assertOwner(ctx: TenantCtx) {
  if (ctx.roleKey !== 'OWNER') throw new AppError('PERMISSION_DENIED', 'Only the gym owner can manage master values');
}

export const masterListsService = {
  lists: () => masterListsRepo.lists(platformDb()),
  fixed: () => fixed,
  async templates(list: string) {
    const db = platformDb();
    await assertList(db, list);
    return masterListsRepo.templates(db, list);
  },
  async saveTemplate(ctx: VendorCtx, list: string, code: string, value: MasterValueInput) {
    return withVendor(async (db) => {
      await assertList(db, list, code);
      const result = await masterListsRepo.saveTemplate(db, list, code, value);
      await audit(db, ctx.actor, {
        tenantId: null,
        action: 'master.template.save',
        entityType: 'master_template',
        after: { list, code, active: value.active },
      });
      return result;
    });
  },
  values(ctx: TenantCtx, list: string) {
    return withTenant(ctx, async (db) => {
      await assertList(db, list);
      return masterListsRepo.values(db, ctx.tenantId, list);
    });
  },
  saveValue(ctx: TenantCtx, list: string, code: string, value: MasterValueInput) {
    assertOwner(ctx);
    return withTenant(ctx, async (db) => {
      await assertList(db, list, code);
      const result = await masterListsRepo.saveValue(db, ctx.tenantId, list, code, value);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'master.value.save',
        entityType: 'master_value',
        after: { list, code, active: value.active },
      });
      return result;
    });
  },
  reorder(ctx: TenantCtx, list: string, codes: string[]) {
    assertOwner(ctx);
    return withTenant(ctx, async (db) => {
      await assertList(db, list);
      const current = await masterListsRepo.values(db, ctx.tenantId, list);
      if (current.length !== codes.length || !current.every((value) => codes.includes(value.code))) {
        throw new AppError('CONFLICT', 'Reload the list and submit every current value in the desired order');
      }
      await masterListsRepo.reorder(db, ctx.tenantId, list, codes);
      await audit(db, ctx.actor, { tenantId: ctx.tenantId, action: 'master.values.reorder', after: { list, codes } });
      return masterListsRepo.values(db, ctx.tenantId, list);
    });
  },
  usage(ctx: TenantCtx, list: string, code: string) {
    return withTenant(ctx, async (db) => {
      await assertList(db, list);
      return masterListsRepo.usage(db, ctx.tenantId, list, code);
    });
  },
  syncIn: (db: Db, tenantId: string) => masterListsRepo.sync(db, tenantId),
  tenantSync(ctx: TenantCtx) {
    assertOwner(ctx);
    return this.sync(ctx, ctx.tenantId);
  },
  sync(ctx: TenantCtx | VendorCtx, tenantId: string) {
    return withTenant(tenantId, async (db) => {
      const added = await masterListsRepo.sync(db, tenantId);
      await audit(db, ctx.actor, { tenantId, action: 'master.values.sync', after: { added } });
      return { added };
    });
  },
};
