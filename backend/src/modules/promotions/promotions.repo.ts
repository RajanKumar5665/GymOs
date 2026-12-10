import type { Campaign, CampaignInput, CouponInput, MembershipCoupon } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const campaignFields = sql`id, title, body, segment, sent_at AS "sentAt", recipient_count AS "recipientCount"`;

export const promotionsRepo = {
  campaigns(db: Db, tenant: string, user: string | null) {
    return db.many<Campaign>(
      sql`SELECT ${campaignFields} FROM gym.campaigns WHERE tenant_id = $1
      AND ($2::uuid IS NULL OR created_by = $2) ORDER BY created_at DESC, id DESC LIMIT 100`,
      [tenant, user],
    );
  },
  createCampaign(db: Db, tenant: string, user: string, input: CampaignInput) {
    return db.one<Campaign>(
      sql`INSERT INTO gym.campaigns (tenant_id, title, body, segment, created_by)
      VALUES ($1, $2, $3, $4, $5) RETURNING ${campaignFields}`,
      [tenant, input.title, input.body, input.segment, user],
    );
  },
  lockCampaign(db: Db, tenant: string, id: string, user: string | null) {
    return db.maybeOne<Campaign>(
      sql`SELECT ${campaignFields} FROM gym.campaigns
      WHERE tenant_id = $1 AND id = $2 AND ($3::uuid IS NULL OR created_by = $3) FOR UPDATE`,
      [tenant, id, user],
    );
  },
  publish(db: Db, tenant: string, id: string, count: number) {
    return db.one<Campaign>(
      sql`UPDATE gym.campaigns SET sent_at = now(), recipient_count = $3
      WHERE tenant_id = $1 AND id = $2 RETURNING ${campaignFields}`,
      [tenant, id, count],
    );
  },
  recipients(
    db: Db,
    tenant: string,
    id: string,
    segment: Campaign['segment'],
    branches: string[] | null,
    today: string,
    end: string,
  ) {
    return db.exec(
      sql`INSERT INTO gym.campaign_recipients (tenant_id, campaign_id, member_id)
      SELECT $1, $2, m.id FROM gym.members m JOIN gym.campaign_preferences cp ON cp.tenant_id = m.tenant_id AND cp.member_id = m.id
      WHERE m.tenant_id = $1 AND m.status = 'ACTIVE' AND m.user_id IS NOT NULL AND cp.opted_in
        AND ($4::uuid[] IS NULL OR m.home_branch_id = ANY($4))
        AND ($3 = 'ACTIVE' OR EXISTS (SELECT FROM gym.memberships ms WHERE ms.tenant_id = m.tenant_id AND ms.member_id = m.id
          AND ms.start_date <= $5 AND ms.end_date BETWEEN $5 AND $6 AND ms.status IN ('ACTIVE','UPCOMING')))
      FOR SHARE OF cp`,
      [tenant, id, segment, branches, today, end],
    );
  },
  async preference(db: Db, tenant: string, member: string) {
    return (
      (await db.maybeOne<{ optedIn: boolean }>(
        sql`SELECT opted_in AS "optedIn" FROM gym.campaign_preferences
      WHERE tenant_id = $1 AND member_id = $2`,
        [tenant, member],
      )) ?? { optedIn: false }
    );
  },
  preferenceUpdate(db: Db, tenant: string, member: string, optedIn: boolean) {
    return db.one<{ optedIn: boolean }>(
      sql`INSERT INTO gym.campaign_preferences (tenant_id, member_id, opted_in)
      VALUES ($1, $2, $3) ON CONFLICT (tenant_id, member_id) DO UPDATE
      SET opted_in = EXCLUDED.opted_in, updated_at = now() RETURNING opted_in AS "optedIn"`,
      [tenant, member, optedIn],
    );
  },
  inbox(db: Db, tenant: string, member: string) {
    return db.many<{ id: string; title: string; body: string; sentAt: string }>(
      sql`SELECT c.id, c.title, c.body, c.sent_at AS "sentAt"
      FROM gym.campaign_recipients r JOIN gym.campaigns c ON c.tenant_id = r.tenant_id AND c.id = r.campaign_id
      WHERE r.tenant_id = $1 AND r.member_id = $2 AND c.sent_at IS NOT NULL ORDER BY c.sent_at DESC, c.id DESC LIMIT 100`,
      [tenant, member],
    );
  },
  coupons(db: Db, tenant: string) {
    return db.many<MembershipCoupon>(
      sql`SELECT c.id, c.code, c.rate_bp AS "rateBp", c.ends_on::text AS "endsOn",
      c.max_redemptions AS "maxRedemptions", c.active, (SELECT count(*)::int FROM gym.coupon_redemptions r
        WHERE r.tenant_id = c.tenant_id AND r.coupon_id = c.id) AS redeemed
      FROM gym.membership_coupons c WHERE c.tenant_id = $1 ORDER BY c.active DESC, c.ends_on DESC, c.id LIMIT 150`,
      [tenant],
    );
  },
  createCoupon(db: Db, tenant: string, input: CouponInput) {
    return db.one<{ id: string }>(
      sql`INSERT INTO gym.membership_coupons (tenant_id, code, rate_bp, ends_on, max_redemptions)
      VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [tenant, input.code, input.rateBp, input.endsOn, input.maxRedemptions],
    );
  },
  couponStatus(db: Db, tenant: string, id: string, active: boolean) {
    return db.exec(sql`UPDATE gym.membership_coupons SET active = $3 WHERE tenant_id = $1 AND id = $2`, [
      tenant,
      id,
      active,
    ]);
  },
  lockCoupon(db: Db, tenant: string, code: string) {
    return db.maybeOne<Omit<MembershipCoupon, 'redeemed'>>(
      sql`SELECT id, code, rate_bp AS "rateBp", ends_on::text AS "endsOn",
      max_redemptions AS "maxRedemptions", active FROM gym.membership_coupons WHERE tenant_id = $1 AND code = $2 FOR UPDATE`,
      [tenant, code],
    );
  },
  usage(db: Db, tenant: string, id: string, member: string) {
    return db.one<{ count: number; used: boolean }>(
      sql`SELECT count(*)::int AS count,
      COALESCE(bool_or(member_id = $3), false) AS used FROM gym.coupon_redemptions
      WHERE tenant_id = $1 AND coupon_id = $2`,
      [tenant, id, member],
    );
  },
  redeem(db: Db, tenant: string, coupon: string, member: string, membership: string, discount: number) {
    return db.exec(
      sql`INSERT INTO gym.coupon_redemptions (tenant_id, coupon_id, member_id, membership_id, discount_paise)
      VALUES ($1, $2, $3, $4, $5)`,
      [tenant, coupon, member, membership, discount],
    );
  },
};
