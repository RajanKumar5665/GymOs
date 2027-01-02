import type { ChallengeInput, MemberChallenge } from '@gymos/shared';
import { withTenant } from '../../db/sql';
import type { TenantCtx } from '../../lib/context';
import { todayInTenant } from '../../lib/dates';
import { notFound } from '../../lib/errors';
import { audit } from '../platform/audit.repo';
import { challengesRepo as repo } from './challenges.repo';

/** Members see each other as "Asha S.", never a full name. */
export function publicName(fullName: string) {
  const [first = 'Member', ...rest] = fullName.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${[...last][0]!.toUpperCase()}.` : first;
}

export const challengesService = {
  list(ctx: TenantCtx) {
    return withTenant(ctx, (db) => repo.list(db, ctx.tenantId, null));
  },
  leaderboard(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      const challenge = await repo.get(db, ctx.tenantId, id);
      if (!challenge) throw notFound('Challenge');
      return repo.ranks(db, ctx.tenantId, challenge, ctx.timezone, 100, null);
    });
  },
  create(ctx: TenantCtx, input: ChallengeInput) {
    return withTenant(ctx, async (db) => {
      const challenge = await repo.insert(db, ctx.tenantId, input);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'challenge.create',
        entityType: 'challenge',
        entityId: challenge.id,
        after: { ...input },
      });
      return challenge;
    });
  },
  archive(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      if (!(await repo.archive(db, ctx.tenantId, id))) throw notFound('Challenge');
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'challenge.archive',
        entityType: 'challenge',
        entityId: id,
      });
    });
  },
  mine(ctx: TenantCtx): Promise<MemberChallenge[]> {
    return withTenant(ctx, async (db) => {
      const result: MemberChallenge[] = [];
      for (const challenge of await repo.list(db, ctx.tenantId, todayInTenant(ctx.timezone))) {
        const ranks = await repo.ranks(db, ctx.tenantId, challenge, ctx.timezone, 10, ctx.memberId);
        const me = ranks.find((row) => row.memberId === ctx.memberId);
        result.push({
          ...challenge,
          myVisits: me?.visits ?? 0,
          myRank: me?.rank ?? null,
          leaders: ranks.slice(0, 10).map((row) => ({
            name: publicName(row.name),
            visits: row.visits,
            rank: row.rank,
            me: row === me,
          })),
        });
      }
      return result;
    });
  },
};
