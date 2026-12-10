import type { Member, MemberCreateInput, MemberImportInput } from '@gymos/shared';
import { isUniqueViolation, withTenant, type Db } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { decodeCursor, toPage } from '../../lib/pagination';
import { queueRepo } from '../../jobs/queue.repo';
import { invoiceWhatsAppRepo } from '../invoice-whatsapp/invoice-whatsapp.repo';
import { branchesService } from '../branches/branches.service';
import { audit } from '../platform/audit.repo';
import { entitlements } from '../platform/entitlements.repo';
import { membersRepo, type MemberFilters } from './members.repo';

type ListQuery = Omit<MemberFilters, 'cursor' | 'branchScope'> & { cursor?: string };

export const membersService = {
  list(ctx: TenantCtx, query: ListQuery) {
    return withTenant(ctx, async (db) => {
      const rows = await membersRepo.list(db, ctx.tenantId, todayInTenant(ctx.timezone), {
        ...query,
        cursor: decodeCursor(query.cursor),
        branchScope: branchScope(ctx),
      });
      return toPage(rows, query.limit);
    });
  },

  get(ctx: TenantCtx, id: string): Promise<Member> {
    return withTenant(ctx, (db) => this.getIn(db, ctx, id));
  },

  async getIn(db: Db, ctx: TenantCtx, id: string): Promise<Member> {
    const m = await membersRepo.get(db, ctx.tenantId, todayInTenant(ctx.timezone), id);
    if (!m) throw notFound('Member');
    if (!ctx.allBranches && ctx.kind === 'STAFF' && !ctx.branchIds.includes(m.homeBranchId)) throw notFound('Member');
    return m;
  },

  /** Used by other modules inside their transaction. Throws NOT_FOUND for other tenants' ids. */
  async requireMember(db: Db, tenantId: string, id: string) {
    const m = await membersRepo.basic(db, tenantId, id);
    if (!m) throw notFound('Member');
    return m;
  },

  /** Create inside an existing transaction (desk, lead conversion, enrollment). */
  async createIn(
    db: Db,
    ctx: { tenantId: string; userId: string | null; actor: TenantCtx['actor']; tenantName?: string },
    input: MemberCreateInput & { homeBranchId: string; status?: 'ACTIVE' | 'PENDING_APPROVAL'; userId?: string | null },
  ) {
    await entitlements.assertLimit(ctx.tenantId, 'max_members', await membersRepo.countActive(db, ctx.tenantId));
    const existing = await membersRepo.findActiveByPhone(db, ctx.tenantId, input.phone);
    if (existing)
      throw new AppError('MEMBER_PHONE_EXISTS', `${existing.fullName} already uses this phone number`, {
        memberId: existing.id,
      });
    const memberCode = await membersRepo.nextMemberCode(db, ctx.tenantId);
    try {
      const { id } = await membersRepo.insert(db, ctx.tenantId, { ...input, memberCode, createdBy: ctx.userId });
      await membersRepo.insertConsent(
        db,
        ctx.tenantId,
        id,
        'PRIVACY',
        '2026-12',
        true,
        input.source === 'APP' ? 'APP' : 'DESK',
      );
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'member.create',
        entityType: 'member',
        entityId: id,
        after: { memberCode, source: input.source },
      });
      await queueRepo.enqueue(
        db,
        'notify.member-welcome',
        { tenantId: ctx.tenantId, memberId: id },
        { tenantId: ctx.tenantId, dedupeKey: `welcome:${id}` },
      );
      return { id, memberCode };
    } catch (err) {
      if (isUniqueViolation(err, 'members_phone_uq'))
        throw new AppError('MEMBER_PHONE_EXISTS', 'A member with this phone already exists');
      throw err;
    }
  },

  findByPhone: membersRepo.findActiveByPhone,
  linkUser: membersRepo.linkUser,
  contacts: membersRepo.contacts,

  create(ctx: TenantCtx, input: MemberCreateInput) {
    return withTenant(ctx, async (db) => {
      const branch = await branchesService.resolveBranch(db, ctx, input.homeBranchId);
      const { id } = await this.createIn(db, ctx, { ...input, homeBranchId: branch.id });
      return this.getIn(db, ctx, id);
    });
  },

  importMembers(ctx: TenantCtx, input: MemberImportInput) {
    return withTenant(ctx, async (db) => {
      const branch = await branchesService.resolveBranch(db, ctx, input.homeBranchId);
      for (const [index, member] of input.members.entries()) {
        try {
          await this.createIn(db, ctx, { ...member, source: 'IMPORT', tags: [], homeBranchId: branch.id });
        } catch (error) {
          if (error instanceof AppError) {
            throw new AppError(error.code, `Member ${index + 1}: ${error.message}`);
          }
          throw error;
        }
      }
      return { imported: input.members.length };
    });
  },

  update(ctx: TenantCtx, id: string, patch: Partial<MemberCreateInput>) {
    return withTenant(ctx, async (db) => {
      const before = await this.getIn(db, ctx, id);
      if (patch.homeBranchId) await branchesService.resolveBranch(db, ctx, patch.homeBranchId);
      if (patch.phone && patch.phone !== before.phone) {
        const clash = await membersRepo.findActiveByPhone(db, ctx.tenantId, patch.phone);
        if (clash && clash.id !== id)
          throw new AppError('MEMBER_PHONE_EXISTS', `${clash.fullName} already uses this phone number`, {
            memberId: clash.id,
          });
      }
      await membersRepo.update(db, ctx.tenantId, id, patch);
      if (patch.phone && patch.phone !== before.phone) {
        await invoiceWhatsAppRepo.invalidatePhone(db, ctx.tenantId, id, patch.phone);
      }
      const after = await this.getIn(db, ctx, id);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'member.update',
        entityType: 'member',
        entityId: id,
        before: pickChanged(before, patch),
        after: patch,
      });
      return after;
    });
  },

  setStatus(ctx: TenantCtx, id: string, status: 'ACTIVE' | 'ARCHIVED') {
    return withTenant(ctx, async (db) => {
      const before = await this.getIn(db, ctx, id);
      if (status === 'ACTIVE' && before.status === 'ARCHIVED') {
        await entitlements.assertLimit(ctx.tenantId, 'max_members', await membersRepo.countActive(db, ctx.tenantId));
        const clash = await membersRepo.findActiveByPhone(db, ctx.tenantId, before.phone);
        if (clash) throw new AppError('MEMBER_PHONE_EXISTS', `${clash.fullName} already uses this phone number`);
      }
      await membersRepo.setStatus(db, ctx.tenantId, id, status);
      const action =
        status === 'ARCHIVED'
          ? 'member.archive'
          : before.status === 'PENDING_APPROVAL'
            ? 'member.approve'
            : 'member.restore';
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action,
        entityType: 'member',
        entityId: id,
        before: { status: before.status },
        after: { status },
      });
      return this.getIn(db, ctx, id);
    });
  },
};

function pickChanged(before: Member, patch: object) {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) out[k] = (before as unknown as Record<string, unknown>)[k];
  return out;
}
