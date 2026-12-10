/** Lead pipeline: NEW → CONTACTED → TRIAL → WON (converted to member) / LOST (with reason). */
import type { AssignMembershipInput } from '@gymos/shared';
import { withTenant, type Db } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { AppError, notFound } from '../../lib/errors';
import { decodeCursor, toPage } from '../../lib/pagination';
import { branchesService } from '../branches/branches.service';
import { membersService } from '../members/members.service';
import { membershipsService } from '../memberships/memberships.service';
import { audit } from '../platform/audit.repo';
import { leadsRepo } from './leads.repo';

async function getScoped(db: Db, ctx: TenantCtx, id: string, lock = false) {
  const lead = lock ? await leadsRepo.lock(db, ctx.tenantId, id) : await leadsRepo.get(db, ctx.tenantId, id);
  if (!lead || (!ctx.allBranches && !ctx.branchIds.includes(lead.branchId))) throw notFound('Lead');
  return lead;
}

export const leadsService = {
  list(ctx: TenantCtx, query: { status?: string; q?: string; dueOnly?: boolean; cursor?: string; limit: number }) {
    return withTenant(ctx, async (db) =>
      toPage(
        await leadsRepo.list(db, ctx.tenantId, {
          ...query,
          branchScope: branchScope(ctx),
          cursor: decodeCursor(query.cursor),
        }),
        query.limit,
      ),
    );
  },

  get(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => ({
      lead: await getScoped(db, ctx, id),
      activities: await leadsRepo.activities(db, ctx.tenantId, id),
    }));
  },

  create(
    ctx: TenantCtx,
    input: {
      fullName: string;
      phone: string;
      email?: string;
      source: string;
      interest?: string;
      branchId?: string;
      nextFollowUpAt?: string;
    },
  ) {
    return withTenant(ctx, async (db) => {
      const branch = await branchesService.resolveBranch(db, ctx, input.branchId);
      const { id } = await leadsRepo.insert(db, ctx.tenantId, { ...input, branchId: branch.id, createdBy: ctx.userId });
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'lead.create',
        entityType: 'lead',
        entityId: id,
        after: { source: input.source },
      });
      return getScoped(db, ctx, id);
    });
  },

  update(
    ctx: TenantCtx,
    id: string,
    patch: {
      status?: 'NEW' | 'CONTACTED' | 'TRIAL' | 'LOST';
      lostReason?: string;
      interest?: string;
      nextFollowUpAt?: string | null;
      assignedTo?: string | null;
    },
  ) {
    return withTenant(ctx, async (db) => {
      const lead = await getScoped(db, ctx, id, true);
      if (lead.status === 'WON') throw new AppError('LEAD_ALREADY_CONVERTED', 'This lead is already a member');
      if (patch.status === 'LOST' && !patch.lostReason && !lead.lostReason)
        throw new AppError('VALIDATION_FAILED', 'Tell us why this lead was lost');
      await leadsRepo.update(db, ctx.tenantId, id, {
        ...patch,
        lostReason: patch.status && patch.status !== 'LOST' ? null : patch.lostReason,
        nextFollowUpAt: patch.status === 'LOST' ? null : patch.nextFollowUpAt,
      });
      if (patch.status && patch.status !== lead.status) {
        await leadsRepo.addActivity(db, ctx.tenantId, {
          leadId: id,
          type: 'STATUS_CHANGE',
          body: `${lead.status} → ${patch.status}${patch.lostReason ? `: ${patch.lostReason}` : ''}`,
          createdBy: ctx.userId,
        });
      }
      return getScoped(db, ctx, id);
    });
  },

  addActivity(ctx: TenantCtx, id: string, input: { type: string; body: string }) {
    return withTenant(ctx, async (db) => {
      const lead = await getScoped(db, ctx, id, true);
      await leadsRepo.addActivity(db, ctx.tenantId, {
        leadId: id,
        type: input.type,
        body: input.body,
        createdBy: ctx.userId,
      });
      if (lead.status === 'NEW' && ['CALL', 'WHATSAPP', 'VISIT'].includes(input.type))
        await leadsRepo.update(db, ctx.tenantId, id, { status: 'CONTACTED' });
      return leadsRepo.activities(db, ctx.tenantId, id);
    });
  },

  /** One click: lead → member (+ optional membership & payment), all in one transaction. */
  convert(ctx: TenantCtx, id: string, membership: AssignMembershipInput | undefined, idempotencyKey: string | null) {
    return withTenant(ctx, async (db) => {
      const lead = await getScoped(db, ctx, id, true);
      if (lead.status === 'WON')
        throw new AppError('LEAD_ALREADY_CONVERTED', 'This lead is already a member', {
          memberId: lead.convertedMemberId,
        });
      const { id: memberId } = await membersService.createIn(db, ctx, {
        fullName: lead.fullName,
        phone: lead.phone,
        email: lead.email ?? undefined,
        source: 'LEAD',
        tags: [],
        homeBranchId: lead.branchId,
      });
      await leadsRepo.markWon(db, ctx.tenantId, id, memberId);
      await leadsRepo.addActivity(db, ctx.tenantId, {
        leadId: id,
        type: 'CONVERTED',
        body: 'Converted to member',
        createdBy: ctx.userId,
      });
      const sale = membership ? await membershipsService.assignIn(db, ctx, memberId, membership, idempotencyKey) : null;
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'lead.convert',
        entityType: 'lead',
        entityId: id,
        after: { memberId },
      });
      return { memberId, membership: sale?.membership ?? null, invoice: sale?.invoice ?? null };
    });
  },

  stats: leadsRepo.stats,
  funnel: leadsRepo.funnel,
};
