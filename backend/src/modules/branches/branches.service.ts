import type { Branch } from '@gymos/shared';
import { withTenant, type Db } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { decrypt, encrypt, randomToken } from '../../lib/crypto';
import { AppError, notFound } from '../../lib/errors';
import { audit } from '../platform/audit.repo';
import { entitlements } from '../platform/entitlements.repo';
import { branchesRepo } from './branches.repo';

interface BranchInput {
  name: string;
  code: string;
  stateCode?: string;
  gstin?: string;
  address: Record<string, string | undefined>;
  latitude?: number;
  longitude?: number;
}

export const branchesService = {
  list(ctx: TenantCtx) {
    return withTenant(ctx, (db) => branchesRepo.list(db, ctx.tenantId, branchScope(ctx)));
  },

  /** Used by provisioning (no limit check) and by create(). */
  async insert(db: Db, tenantId: string, input: BranchInput): Promise<Branch> {
    const row = await branchesRepo
      .insert(db, tenantId, { ...input, qrSecretEnc: encrypt(randomToken(32)) })
      .catch((e) => {
        if ((e as AppError).code === 'NOT_FOUND')
          throw new AppError('CONFLICT', `Branch code ${input.code} is already used`);
        throw e;
      });
    return row;
  },

  create(ctx: TenantCtx, input: BranchInput) {
    return withTenant(ctx, async (db) => {
      await entitlements.assertLimit(ctx.tenantId, 'max_branches', await branchesRepo.count(db, ctx.tenantId));
      const branch = await this.insert(db, ctx.tenantId, input);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'branch.create',
        entityType: 'branch',
        entityId: branch.id,
        after: branch,
      });
      return branch;
    });
  },

  update(ctx: TenantCtx, id: string, input: BranchInput) {
    return withTenant(ctx, async (db) => {
      const before = await branchesRepo.get(db, ctx.tenantId, id);
      if (!before) throw notFound('Branch');
      const after = await branchesRepo.update(db, ctx.tenantId, id, input);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'branch.update',
        entityType: 'branch',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  },

  /** Resolve which branch an action happens at: explicit (and allowed) or the user's first branch. */
  async resolveBranch(db: Db, ctx: TenantCtx, branchId?: string): Promise<Branch> {
    if (branchId) {
      const b = await branchesRepo.get(db, ctx.tenantId, branchId);
      if (!b) throw notFound('Branch');
      if (!ctx.allBranches && !ctx.branchIds.includes(b.id))
        throw new AppError('FORBIDDEN', 'You do not have access to this branch');
      return b;
    }
    if (!ctx.allBranches && ctx.branchIds.length) {
      const b = await branchesRepo.get(db, ctx.tenantId, ctx.branchIds[0]!);
      if (b) return b;
    }
    const first = await branchesRepo.first(db, ctx.tenantId);
    if (!first) throw new AppError('CONFLICT', 'Create a branch first');
    return first;
  },

  async firstBranch(db: Db, tenantId: string): Promise<Branch> {
    const b = await branchesRepo.first(db, tenantId);
    if (!b) throw new AppError('CONFLICT', 'This gym has no active branch');
    return b;
  },

  count: branchesRepo.count,

  get(db: Db, tenantId: string, id: string) {
    return branchesRepo.get(db, tenantId, id);
  },

  async qrSecret(db: Db, tenantId: string, branchId: string): Promise<string | null> {
    const row = await branchesRepo.qrSecret(db, tenantId, branchId);
    return row && row.isActive ? decrypt(row.qrSecretEnc) : null;
  },
};
