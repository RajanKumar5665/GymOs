/**
 * Zod input schemas shared by backend (validation), web and mobile (forms).
 * Outputs (DTOs) are plain interfaces in ./types.ts.
 */
import { z } from 'zod';
import { MODULES } from './modules';
import { SYSTEM_ROLES } from './permissions';

// ───────────────────────── primitives ─────────────────────────
export const PHONE_REGEX = /^\+91[6-9]\d{9}$/;

/** Accepts "9876543210", "09876543210", "+91 98765 43210" → "+919876543210". */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`;
  return digits;
}

export const phone = z
  .string()
  .trim()
  .transform(normalizePhone)
  .refine((v) => PHONE_REGEX.test(v), 'Enter a valid Indian mobile number');

export const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email'));
export const uuid = z.uuid();
export const isoDate = z.iso.date();
export const paise = z.number().int().nonnegative();
export const positivePaise = z.number().int().positive();
export const password = z.string().min(10, 'Password must be at least 10 characters').max(200);
export const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9-]{2,30}[a-z0-9]$/, '4–32 chars: lowercase letters, numbers, hyphens');
export const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Invalid GSTIN');

const optionalText = (max = 500) => z.string().trim().max(max).optional();

export const IdParam = z.object({ id: uuid });

export const PaginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
});

// ───────────────────────── auth ─────────────────────────
export const OtpRequestInput = z.object({ phone });
export const OtpVerifyInput = z.object({ phone, code: z.string().regex(/^\d{6}$/) });
export const LoginInput = z.object({ email, password: z.string().min(1) });
export const VendorLoginInput = LoginInput.extend({
  totp: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});
export const SwitchTenantInput = z.object({ tenantId: uuid });
export const AcceptInvitationInput = z.object({
  fullName: z.string().trim().min(2).max(120),
  password,
  acceptTerms: z.literal(true, { error: 'You must accept the terms' }),
});

// ───────────────────────── vendor ─────────────────────────
export const TENANT_STATUSES = [
  'PROVISIONING',
  'PROVISIONING_FAILED',
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'SUSPENDED',
  'ARCHIVED',
] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const CreateTenantInput = z.object({
  name: z.string().trim().min(2).max(120),
  legalName: optionalText(200),
  slug,
  gstin: gstin.optional().or(z.literal('').transform(() => undefined)),
  city: optionalText(80),
  stateCode: z
    .string()
    .regex(/^\d{2}$/)
    .optional(),
  timezone: z.string().default('Asia/Kolkata'),
  ownerName: z.string().trim().min(2).max(120),
  ownerEmail: email,
  ownerPhone: phone.optional(),
  planCode: z.string().min(1),
  trialDays: z.number().int().min(0).max(90).default(14),
});
export type CreateTenantInput = z.infer<typeof CreateTenantInput>;

const domainHostname = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/,
    'Enter a hostname such as gym.example.com',
  );
export const TenantDomainInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('SUBDOMAIN') }),
  z.object({
    kind: z.literal('CUSTOM'),
    hostname: domainHostname,
    renewalOwner: z.enum(['PLATFORM', 'TENANT']).default('TENANT'),
  }),
  z.object({ kind: z.literal('EMBED'), hostname: domainHostname, renewalOwner: z.literal('TENANT').default('TENANT') }),
]);
export const TenantOnboardingInput = CreateTenantInput.extend({
  domain: TenantDomainInput.default({ kind: 'SUBDOMAIN' }),
  languages: z
    .array(z.enum(['en', 'hi']))
    .min(1)
    .max(2)
    .default(['en'])
    .transform((values) => [...new Set(values)]),
});
export type TenantOnboardingInput = z.infer<typeof TenantOnboardingInput>;
export const TENANT_LIFECYCLES = ['SETUP', 'TEST', 'LIVE', 'PAUSED', 'CLOSED'] as const;
export type TenantLifecycle = (typeof TENANT_LIFECYCLES)[number];

export const UpdateTenantInput = CreateTenantInput.pick({ name: true, legalName: true, city: true }).partial();

export const SetTenantStatusInput = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']),
  reason: z.string().trim().min(3).max(500),
});

export const ModuleOverridesInput = z.object({
  overrides: z.array(
    z.object({
      moduleKey: z.enum(Object.values(MODULES) as [string, ...string[]]),
      state: z.enum(['ENABLED', 'DISABLED']).nullable(), // null = follow plan
    }),
  ),
});

export const ChangePlanInput = z.object({ planCode: z.string().min(1) });

// ───────────────────────── gym: branches & staff ─────────────────────────
export const BranchInput = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,3}$/, '1–3 letters/numbers'),
  stateCode: z
    .string()
    .regex(/^\d{2}$/)
    .optional(),
  gstin: gstin.optional(),
  address: z.object({ line1: optionalText(200), city: optionalText(80), pincode: optionalText(10) }).default({}),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

export const StaffInviteInput = z.object({
  fullName: z.string().trim().min(2).max(120),
  email,
  phone: phone.optional(),
  roleKey: z.enum(SYSTEM_ROLES.filter((r) => r !== 'OWNER') as [string, ...string[]]),
  branchIds: z.array(uuid).default([]),
  allBranches: z.boolean().default(false),
});

// ───────────────────────── gym: members ─────────────────────────
export const GENDERS = ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'] as const;
export const MEMBER_SOURCES = ['WALK_IN', 'REFERRAL', 'LEAD', 'IMPORT', 'APP', 'OTHER'] as const;

export const MemberCreateInput = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone,
  email: email.optional(),
  gender: z.enum(GENDERS).optional(),
  dateOfBirth: isoDate.optional(),
  homeBranchId: uuid.optional(),
  source: z.enum(MEMBER_SOURCES).default('WALK_IN'),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
  emergencyContact: z.object({ name: z.string().trim().max(120), phone }).optional(),
  notes: optionalText(2000),
  referredByMemberId: uuid.optional(),
});
export type MemberCreateInput = z.infer<typeof MemberCreateInput>;

export const MemberUpdateInput = MemberCreateInput.omit({ source: true, referredByMemberId: true }).partial();

export const MemberImportInput = z.object({
  members: z
    .array(
      MemberCreateInput.pick({ fullName: true, phone: true, email: true })
        .extend({
          plan: z.string().trim().min(1).max(120).optional(),
          planEndsOn: isoDate.optional(),
          duePaise: paise.optional(),
        })
        .refine((row) => Boolean(row.plan) === Boolean(row.planEndsOn), {
          path: ['planEndsOn'],
          message: 'Give both the plan and its end date, or neither',
        }),
    )
    .min(1)
    .max(50),
  homeBranchId: uuid.optional(),
});
export type MemberImportInput = z.infer<typeof MemberImportInput>;

export const MemberListQuery = PaginationQuery.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['PENDING_APPROVAL', 'ACTIVE', 'ARCHIVED']).optional(),
  membership: z.enum(['ACTIVE', 'EXPIRING', 'EXPIRED', 'NONE']).optional(),
  branchId: uuid.optional(),
});

// ───────────────────────── gym: plans & memberships ─────────────────────────
export const MembershipPlanInput = z.object({
  name: z.string().trim().min(2).max(120),
  durationDays: z.number().int().min(1).max(3650),
  pricePaise: paise,
  gstRateBp: z
    .number()
    .int()
    .refine((v) => [0, 500, 1200, 1800, 2800].includes(v), 'GST must be 0/5/12/18/28%')
    .default(1800),
  priceIncludesGst: z.boolean().default(true),
  maxFreezeDays: z.number().int().min(0).max(365).default(0),
  maxFreezes: z.number().int().min(0).max(12).default(0),
  isActive: z.boolean().default(true),
});

export const PAYMENT_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'ONLINE', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PaymentInput = z.object({
  amountPaise: positivePaise,
  method: z.enum(PAYMENT_METHODS),
  reference: optionalText(100),
  notes: optionalText(500),
});
export type PaymentInput = z.infer<typeof PaymentInput>;

export const CouponCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{2,24}$/);
export const AssignMembershipInput = z.object({
  couponCode: CouponCode.optional(),
  planId: uuid,
  startDate: isoDate.optional(), // default: day after current membership ends, or today
  discountPaise: paise.default(0),
  payment: PaymentInput.optional(),
  dueDate: isoDate.optional(),
  branchId: uuid.optional(),
});
export type AssignMembershipInput = z.infer<typeof AssignMembershipInput>;

export const FreezeInput = z.object({
  startDate: isoDate,
  days: z.number().int().min(1).max(365),
  reason: optionalText(500),
});

export const CancelMembershipInput = z.object({ reason: z.string().trim().min(3).max(500) });

// ───────────────────────── gym: leads ─────────────────────────
export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'TRIAL', 'WON', 'LOST'] as const;
export const LEAD_SOURCES = ['WALK_IN', 'CALL', 'INSTAGRAM', 'FACEBOOK', 'WEBSITE', 'REFERRAL', 'OTHER'] as const;
export const LEAD_ACTIVITY_TYPES = ['NOTE', 'CALL', 'WHATSAPP', 'VISIT'] as const;

export const LeadCreateInput = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone,
  email: email.optional(),
  source: z.enum(LEAD_SOURCES),
  interest: optionalText(300),
  branchId: uuid.optional(),
  nextFollowUpAt: z.iso.datetime({ offset: true }).optional(),
});

export const LeadUpdateInput = z.object({
  status: z.enum(['NEW', 'CONTACTED', 'TRIAL', 'LOST']).optional(),
  lostReason: optionalText(300),
  interest: optionalText(300),
  nextFollowUpAt: z.iso.datetime({ offset: true }).nullable().optional(),
  assignedTo: uuid.nullable().optional(),
});

export const LeadListQuery = PaginationQuery.extend({
  status: z.enum(LEAD_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
  dueOnly: z.coerce.boolean().optional(),
});

export const LeadActivityInput = z.object({
  type: z.enum(LEAD_ACTIVITY_TYPES),
  body: z.string().trim().min(1).max(2000),
});

export const LeadConvertInput = z.object({ membership: AssignMembershipInput.optional() });

// ───────────────────────── gym: attendance ─────────────────────────
export const ManualCheckInInput = z.object({ memberId: uuid, branchId: uuid.optional() });

const AttendanceCoordinates = {
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
};
export const AttendanceLocationSettings = z.union([
  z.strictObject({ enabled: z.literal(false) }),
  z.strictObject({ enabled: z.literal(true), ...AttendanceCoordinates, radiusM: z.number().int().min(30).max(500) }),
]);
export type AttendanceLocationSettings = z.infer<typeof AttendanceLocationSettings>;
export const AttendanceProof = z.strictObject({
  ...AttendanceCoordinates,
  accuracyM: z.number().gt(0).max(10000),
  measuredAt: z.number().int().positive(),
  selfie: z
    .string()
    .min(8)
    .max(680000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export type AttendanceProof = z.infer<typeof AttendanceProof>;
export const LocationCheckInInput = AttendanceProof.extend({ branchId: uuid });
export const LocationCheckOutInput = AttendanceProof.extend({ attendanceId: uuid });
export const AttendanceListQuery = PaginationQuery.extend({
  memberId: uuid.optional(),
  branchId: uuid.optional(),
  date: isoDate.optional(),
});
export const KioskCreateInput = z.object({ name: z.string().trim().min(2).max(60), branchId: uuid });
export const KioskPairInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{8}$/),
});
export const ScanMemberQrInput = z.object({ qrPayload: z.string().min(10).max(500) });

// ───────────────────────── member app ─────────────────────────
export const EnrollInput = z.object({
  gymCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{6}$/),
  fullName: z.string().trim().min(2).max(120),
});
export const CheckInInput = z.object({
  qrPayload: z.string().min(10).max(500),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
});
export const MeasurementInput = z.object({
  measuredOn: isoDate,
  weightKg: z.number().min(20).max(400).optional(),
  heightCm: z.number().min(80).max(260).optional(),
  bodyFatPercent: z.number().min(2).max(70).optional(),
});
export const MemberProfileUpdateInput = MemberCreateInput.pick({
  email: true,
  gender: true,
  dateOfBirth: true,
  emergencyContact: true,
}).partial();
