/** API response shapes (camelCase). Money fields end in `Paise`, dates are YYYY-MM-DD, instants ISO UTC. */
import type { ModuleKey, ModuleState } from './modules';
import type { Permission } from './permissions';
import type { PaymentMethod, TenantStatus } from './schemas';

export interface Page<T> {
  data: T[];
  meta: { nextCursor: string | null };
}

export type UserKind = 'STAFF' | 'MEMBER';

export interface TenantRef {
  tenantId: string;
  slug: string;
  name: string;
  kind: UserKind;
  status: TenantStatus;
}

export interface AuthTokens {
  accessToken: string;
  /** Mobile only – web receives the refresh token as an HttpOnly cookie. */
  refreshToken?: string;
  expiresIn: number;
}

export interface MeResponse {
  identity: { id: string; fullName: string; phone: string | null; email: string | null };
  tenant: { id: string; slug: string; name: string; status: TenantStatus; timezone: string; gymCode: string } | null;
  user: { id: string; kind: UserKind; roleKey: string | null; allBranches: boolean; branchIds: string[] } | null;
  permissions: Permission[];
  modules: Record<ModuleKey, ModuleState>;
  tenants: TenantRef[];
}

export interface VendorMe {
  id: string;
  email: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'SUPPORT' | 'FINANCE';
}

export interface Tenant {
  id: string;
  slug: string;
  gymCode: string;
  name: string;
  legalName: string | null;
  gstin: string | null;
  city: string | null;
  timezone: string;
  status: TenantStatus;
  planCode: string | null;
  planName: string | null;
  subscriptionStatus: string | null;
  trialEndsAt: string | null;
  memberCount: number;
  createdAt: string;
}

export interface TenantDetail extends Tenant {
  lifecycle?: import('./schemas').TenantLifecycle | null;
  languages?: string[];
  domain?: {
    hostname: string;
    kind: 'SUBDOMAIN' | 'CUSTOM' | 'EMBED';
    verifiedAt: string | Date | null;
    renewalOwner: string;
    verificationCode: string | null;
  } | null;
  modules: {
    key: ModuleKey;
    name: string;
    releaseState: string;
    inPlan: boolean;
    override: 'ENABLED' | 'DISABLED' | null;
    effective: ModuleState;
  }[];
  invitations: {
    id: string;
    email: string;
    expiresAt: string;
    consumedAt: string | null;
    revokedAt: string | null;
    createdAt: string;
  }[];
  provisioning: { step: string; status: string; attempts: number; lastError: string | null; updatedAt: string }[];
}

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  pricePaise: number;
  interval: string;
  modules: ModuleKey[];
  limits: Record<string, number>;
}

export interface AuditLog {
  id: number;
  tenantId: string | null;
  actorType: string;
  actorId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  createdAt: string;
}

export interface Branch {
  id: string;
  name: string;
  code: string;
  stateCode: string | null;
  gstin: string | null;
  address: Record<string, string | undefined>;
  isActive: boolean;
}

export interface StaffUser {
  id: string;
  identityId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  roleKey: string | null;
  roleName: string | null;
  status: 'INVITED' | 'ACTIVE' | 'DISABLED';
  allBranches: boolean;
}

export type MembershipStatus = 'UPCOMING' | 'ACTIVE' | 'FROZEN' | 'EXPIRED' | 'CANCELLED';

export interface MemberSummary {
  id: string;
  memberCode: string;
  fullName: string;
  phone: string;
  email: string | null;
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'ARCHIVED';
  homeBranchId: string;
  tags: string[];
  currentMembership: { id: string; planName: string; endDate: string; status: MembershipStatus } | null;
  duePaise: number;
  lastCheckInAt: string | null;
  createdAt: string;
}

export interface Member extends MemberSummary {
  gender: string | null;
  dateOfBirth: string | null;
  source: string | null;
  emergencyContact: { name: string; phone: string } | null;
  notes: string | null;
  hasApp: boolean;
}

export interface MembershipPlan {
  id: string;
  name: string;
  durationDays: number;
  pricePaise: number;
  gstRateBp: number;
  priceIncludesGst: boolean;
  maxFreezeDays: number;
  maxFreezes: number;
  isActive: boolean;
}

export interface Membership {
  id: string;
  memberId: string;
  planId: string;
  planName: string;
  startDate: string;
  endDate: string;
  status: MembershipStatus;
  invoiceId: string | null;
  frozenDays: number;
  freezeCount: number;
  createdAt: string;
}

export type InvoiceStatus = 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID';

export interface InvoiceLine {
  description: string;
  hsnSac: string | null;
  quantity: number;
  unitPricePaise: number;
  gstRateBp: number;
  taxablePaise: number;
  taxPaise: number;
  lineTotalPaise: number;
}

export interface Payment {
  id: string;
  invoiceId: string;
  amountPaise: number;
  method: PaymentMethod;
  reference: string | null;
  receivedAt: string;
  receivedByName: string | null;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  memberId: string | null;
  memberName: string | null;
  branchId: string;
  subtotalPaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
  dueDate: string | null;
  status: InvoiceStatus;
}

export interface InvoiceDetail extends Invoice {
  lines: InvoiceLine[];
  payments: Payment[];
  seller: {
    name: string;
    legalName: string | null;
    gstin: string | null;
    branchName: string;
    address: Record<string, string | undefined>;
  };
}

export interface Lead {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  source: string;
  interest: string | null;
  status: 'NEW' | 'CONTACTED' | 'TRIAL' | 'WON' | 'LOST';
  lostReason: string | null;
  nextFollowUpAt: string | null;
  assignedTo: string | null;
  convertedMemberId: string | null;
  createdAt: string;
}

export interface LeadActivity {
  id: string;
  type: string;
  body: string | null;
  createdByName: string | null;
  createdAt: string;
}

export type CheckInOutcome =
  | 'ALLOWED'
  | 'ALLOWED_WITH_WARNING'
  | 'DENIED_NO_MEMBERSHIP'
  | 'DENIED_EXPIRED'
  | 'DENIED_FROZEN'
  | 'DENIED_UPCOMING'
  | 'DENIED_SUSPENDED';

export interface AttendanceRecord {
  id: string;
  memberId: string;
  memberName: string;
  memberCode: string;
  branchId: string;
  checkedInAt: string;
  method: 'KIOSK_QR' | 'MEMBER_QR' | 'MANUAL' | 'BIOMETRIC' | 'GPS_SELFIE';
  outcome: CheckInOutcome;
  checkedOutAt?: string | null;
}

export interface AttendanceLocation {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  radiusM: number | null;
}

export interface LocationVisit {
  id: string;
  branchId: string;
  branchName: string;
  checkedInAt: string;
  checkedOutAt: string | null;
}

export interface LocationAttendanceStatus {
  branches: Pick<AttendanceLocation, 'id' | 'name'>[];
  visit: LocationVisit | null;
}

export interface CheckInResult {
  outcome: CheckInOutcome;
  message: string;
  attendanceId: string;
  memberName: string;
  membershipEndDate: string | null;
  daysLeft: number | null;
  duplicate: boolean;
}

export interface Kiosk {
  id: string;
  name: string;
  branchId: string;
  pairingCode: string | null;
  paired: boolean;
  lastSeenAt: string | null;
}

export interface DashboardStats {
  activeMembers: number;
  checkInsToday: number;
  revenueTodayPaise: number;
  revenueMonthPaise: number;
  duesPaise: number;
  expiringIn7Days: number;
  newLeads: number;
  followUpsDue: number;
  expiring: { memberId: string; fullName: string; phone: string; endDate: string }[];
  recentCheckIns: AttendanceRecord[];
}

export interface MemberHome {
  member: { id: string; fullName: string; memberCode: string };
  gym: { name: string; slug: string };
  membership: { planName: string; endDate: string; status: MembershipStatus; daysLeft: number } | null;
  duePaise: number;
  checkInsThisMonth: number;
  streakDays: number;
  lastCheckInAt: string | null;
}

export interface Measurement {
  id: string;
  measuredOn: string;
  weightKg: number | null;
  heightCm: number | null;
  bodyFatPercent: number | null;
  bmi: number | null;
}
