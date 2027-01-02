import { z } from 'zod';
import { CouponCode, isoDate } from './schemas';

export const CampaignInput = z.strictObject({
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(3).max(1500),
  segment: z.enum(['ACTIVE', 'EXPIRING']),
});
export type CampaignInput = z.infer<typeof CampaignInput>;
export interface Campaign extends CampaignInput {
  id: string;
  sentAt: string | null;
  recipientCount: number;
}
export const CampaignPreference = z.strictObject({ optedIn: z.boolean() });

export const CouponInput = z.strictObject({
  code: CouponCode,
  rateBp: z.number().int().min(1).max(10000),
  endsOn: isoDate,
  maxRedemptions: z.number().int().min(1).max(10000),
});
export type CouponInput = z.infer<typeof CouponInput>;
export interface MembershipCoupon extends CouponInput {
  id: string;
  active: boolean;
  redeemed: number;
}

export const ReferralSettingsInput = z.strictObject({ bonusDays: z.number().int().min(0).max(90) });
export interface Referral {
  memberId: string;
  memberName: string;
  joinedAt: string;
  referrerId: string;
  referrerName: string;
  bonusDays: number | null;
  awardedAt: string | null;
  state: 'WAITING_PAYMENT' | 'REFERRER_INACTIVE' | 'READY' | 'AWARDED';
}
