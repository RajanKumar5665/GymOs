/**
 * Check-in policy + kiosks.
 * Every attempt is recorded, including denials, so owners can see "tried to enter with expired plan".
 */
import type {
  AttendanceLocationSettings,
  AttendanceProof,
  CheckInOutcome,
  CheckInResult,
  LocationAttendanceStatus,
  LocationVisit,
} from '@gymos/shared';
import { withTenant, type Db } from '../../db/sql';
import { branchScope, type TenantCtx } from '../../lib/context';
import { randomCode, randomToken, sha256 } from '../../lib/crypto';
import { dayBounds, diffDays, todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { decodeCursor, toPage } from '../../lib/pagination';
import { buildKioskQr, buildMemberQr, memberQrSecret, parseQr, verifyQr } from '../../lib/qr';
import { billingService } from '../billing/billing.service';
import { branchesService } from '../branches/branches.service';
import { membersService } from '../members/members.service';
import { membershipsService } from '../memberships/memberships.service';
import { audit } from '../platform/audit.repo';
import { entitlements } from '../platform/entitlements.repo';
import { tenantLookup } from '../platform/tenant-lookup.repo';
import { settingsRepo } from '../settings/settings.repo';
import { attendanceRepo } from './attendance.repo';
import { locationAttendanceRepo as locations, type VisitLocation } from './location-attendance.repo';

const MESSAGES: Record<CheckInOutcome, string> = {
  ALLOWED: 'Welcome! Have a great workout 💪',
  ALLOWED_WITH_WARNING: 'Checked in – please see the front desk',
  DENIED_NO_MEMBERSHIP: 'No membership found. Please see the front desk.',
  DENIED_EXPIRED: 'Your membership has expired. Renew to continue.',
  DENIED_FROZEN: 'Your membership is frozen today.',
  DENIED_UPCOMING: 'Your membership has not started yet.',
  DENIED_SUSPENDED: 'Access is blocked. Please see the front desk.',
};

interface CheckInArgs {
  tenantId: string;
  timezone: string;
  memberId: string;
  branchId: string;
  method: 'KIOSK_QR' | 'MEMBER_QR' | 'MANUAL' | 'GPS_SELFIE';
  recordedBy: string | null;
  kioskId: string | null;
}

/** Decide + record. Runs inside the caller's tenant transaction. */
async function checkInIn(db: Db, a: CheckInArgs): Promise<CheckInResult> {
  const member = await membersService.requireMember(db, a.tenantId, a.memberId);
  const settings = await settingsRepo.get(db, a.tenantId);
  const today = todayInTenant(a.timezone);

  // Cooldown: scanning twice returns the existing check-in instead of a duplicate row.
  const recent =
    a.method !== 'GPS_SELFIE' && settings.checkinCooldownMin > 0
      ? await attendanceRepo.recentAllowed(db, a.tenantId, a.memberId, settings.checkinCooldownMin)
      : null;
  const covering = await membershipsService.coveringToday(db, a.tenantId, a.memberId, today);
  const daysLeft = covering ? diffDays(today, covering.endDate) : null;
  if (recent) {
    return {
      outcome: 'ALLOWED',
      message: 'Already checked in',
      attendanceId: recent.id,
      memberName: member.fullName,
      membershipEndDate: covering?.endDate ?? null,
      daysLeft,
      duplicate: true,
    };
  }

  let outcome: CheckInOutcome;
  if (member.status !== 'ACTIVE') outcome = 'DENIED_SUSPENDED';
  else if (!covering) {
    const h = await membershipsService.history(db, a.tenantId, a.memberId, today);
    outcome = h.hasUpcoming ? 'DENIED_UPCOMING' : h.hasExpired ? 'DENIED_EXPIRED' : 'DENIED_NO_MEMBERSHIP';
  } else if (covering.frozen) outcome = 'DENIED_FROZEN';
  else {
    const due = await billingService.memberDue(db, a.tenantId, a.memberId);
    if (due > 0 && settings.blockCheckinOnDues) outcome = 'DENIED_SUSPENDED';
    else outcome = due > 0 || (daysLeft !== null && daysLeft <= 3) ? 'ALLOWED_WITH_WARNING' : 'ALLOWED';
  }

  const row = await attendanceRepo.insert(db, a.tenantId, {
    branchId: a.branchId,
    memberId: a.memberId,
    method: a.method,
    outcome,
    membershipId: covering?.id ?? null,
    kioskId: a.kioskId,
    recordedBy: a.recordedBy,
  });

  let message = MESSAGES[outcome];
  if (outcome === 'ALLOWED_WITH_WARNING' && daysLeft !== null && daysLeft <= 3) {
    message =
      daysLeft === 0
        ? 'Checked in – your membership ends today'
        : `Checked in – ${daysLeft} day(s) left on your membership`;
  }
  return {
    outcome,
    message,
    attendanceId: row.id,
    memberName: member.fullName,
    membershipEndDate: covering?.endDate ?? null,
    daysLeft,
    duplicate: false,
  };
}

function assertQr(result: ReturnType<typeof verifyQr>) {
  if (result === 'BAD_SIGNATURE') throw new AppError('QR_INVALID', 'This QR code is not valid for this gym');
  if (result === 'EXPIRED')
    throw new AppError('QR_EXPIRED', 'This QR code has expired – scan the live code on the screen');
}

function memberId(ctx: TenantCtx) {
  if (!ctx.memberId) throw new AppError('FORBIDDEN', 'Member profile not found');
  return ctx.memberId;
}

function publicVisit({ id, branchId, branchName, checkedInAt, checkedOutAt }: VisitLocation): LocationVisit {
  return { id, branchId, branchName, checkedInAt, checkedOutAt };
}

function verifyProof(proof: AttendanceProof, fence: { latitude: number; longitude: number; radiusM: number }) {
  const age = Date.now() - proof.measuredAt;
  if (age > 120_000 || age < -30_000) throw new AppError('VALIDATION_FAILED', 'Get a fresh location and try again');
  if (proof.accuracyM > Math.min(75, fence.radiusM / 2)) {
    throw new AppError(
      'VALIDATION_FAILED',
      'Location is too imprecise. Enable precise location and try near the entrance',
    );
  }
  const rad = Math.PI / 180;
  const a =
    Math.sin(((proof.latitude - fence.latitude) * rad) / 2) ** 2 +
    Math.cos(proof.latitude * rad) *
      Math.cos(fence.latitude * rad) *
      Math.sin(((proof.longitude - fence.longitude) * rad) / 2) ** 2;
  const distance = 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
  if (distance + proof.accuracyM > fence.radiusM) {
    throw new AppError('FORBIDDEN', 'Move closer to the gym entrance and try again');
  }
  const selfie = Buffer.from(proof.selfie, 'base64');
  if (
    selfie.length < 100 ||
    selfie.length > 510_000 ||
    selfie.toString('base64') !== proof.selfie ||
    selfie[0] !== 0xff ||
    selfie[1] !== 0xd8 ||
    selfie[2] !== 0xff ||
    selfie.at(-2) !== 0xff ||
    selfie.at(-1) !== 0xd9
  ) {
    throw new AppError('VALIDATION_FAILED', 'Capture a valid JPEG selfie and try again');
  }
  return { selfie, distanceM: Math.round(distance) };
}

export const attendanceService = {
  locationSettings(ctx: TenantCtx) {
    return withTenant(ctx, (db) => locations.locations(db, ctx.tenantId, branchScope(ctx)));
  },
  setLocation(ctx: TenantCtx, branchId: string, input: AttendanceLocationSettings) {
    return withTenant(ctx, async (db) => {
      await branchesService.resolveBranch(db, ctx, branchId);
      const before = await locations.location(db, ctx.tenantId, branchId);
      const after = await locations.updateLocation(db, ctx.tenantId, branchId, input);
      if (!after) throw notFound('Active branch');
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'attendance.location.update',
        entityType: 'branch',
        entityId: branchId,
        before,
        after,
      });
      return after;
    });
  },
  locationStatus(ctx: TenantCtx): Promise<LocationAttendanceStatus> {
    return withTenant(ctx, async (db) => {
      const visit = await locations.visit(db, ctx.tenantId, memberId(ctx));
      const branches = await locations.locations(db, ctx.tenantId, null);
      return {
        branches: branches.filter((branch) => branch.radiusM !== null).map(({ id, name }) => ({ id, name })),
        visit: visit ? publicVisit(visit) : null,
      };
    });
  },
  locationCheckIn(ctx: TenantCtx, input: AttendanceProof & { branchId: string }) {
    return withTenant(ctx, async (db) => {
      const member = memberId(ctx);
      if (!(await locations.lockMember(db, ctx.tenantId, member))) throw notFound('Member');
      const open = await locations.visit(db, ctx.tenantId, member);
      if (open) {
        if (open.branchId !== input.branchId) throw new AppError('CONFLICT', 'Check out of your current visit first');
        return { visit: publicVisit(open), duplicate: true, message: 'You are already checked in' };
      }
      const branch = await locations.location(db, ctx.tenantId, input.branchId);
      if (!branch) throw notFound('Active branch');
      const { latitude, longitude, radiusM } = branch;
      if (latitude === null || longitude === null || radiusM === null)
        throw new AppError('CONFLICT', 'This branch has not enabled location attendance');
      const { selfie, distanceM } = verifyProof(input, { latitude, longitude, radiusM });
      const result = await checkInIn(db, {
        tenantId: ctx.tenantId,
        timezone: ctx.timezone,
        memberId: member,
        branchId: branch.id,
        method: 'GPS_SELFIE',
        recordedBy: null,
        kioskId: null,
      });
      if (!result.outcome.startsWith('ALLOWED')) return { ...result, visit: null };
      await locations.saveCheckInProof(db, ctx.tenantId, result.attendanceId, branch, selfie, distanceM);
      const visit = await locations.visit(db, ctx.tenantId, member, result.attendanceId);
      if (!visit) throw new Error('Location attendance row missing after insert');
      return { ...result, visit: publicVisit(visit) };
    });
  },
  locationCheckOut(ctx: TenantCtx, input: AttendanceProof & { attendanceId: string }) {
    return withTenant(ctx, async (db) => {
      const member = memberId(ctx);
      if (!(await locations.lockMember(db, ctx.tenantId, member))) throw notFound('Member');
      const visit = await locations.visit(db, ctx.tenantId, member, input.attendanceId);
      if (!visit) throw notFound('Visit');
      if (visit.checkedOutAt)
        return { visit: publicVisit(visit), duplicate: true, message: 'You are already checked out' };
      const { selfie, distanceM } = verifyProof(input, visit);
      const closed = await locations.close(db, ctx.tenantId, visit.id, selfie, distanceM, null);
      if (!closed) throw new AppError('CONFLICT', 'This visit is already closed');
      return { visit: publicVisit({ ...visit, ...closed }), duplicate: false, message: 'Checked out successfully' };
    });
  },
  locationEvidence(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      const row = await locations.evidence(db, ctx.tenantId, id, branchScope(ctx));
      if (!row) throw notFound('Attendance');
      return {
        ...row,
        checkIn: row.checkIn?.toString('base64') ?? null,
        checkOut: row.checkOut?.toString('base64') ?? null,
      };
    });
  },
  staffClose(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      const row = await locations.staffVisit(db, ctx.tenantId, id, branchScope(ctx));
      if (!row || !(await locations.lockMember(db, ctx.tenantId, row.memberId))) throw notFound('Visit');
      const closed = await locations.close(db, ctx.tenantId, id, null, null, ctx.userId);
      if (!closed) throw new AppError('CONFLICT', 'This visit is already closed');
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'attendance.staff_checkout',
        entityType: 'attendance',
        entityId: id,
      });
      return closed;
    });
  },
  /** Member app scans the kiosk's rotating QR. */
  memberScanKiosk(ctx: TenantCtx, qrPayload: string) {
    if (!ctx.memberId) throw new AppError('FORBIDDEN', 'Member profile not found');
    const parsed = parseQr(qrPayload);
    if (!parsed || parsed.kind !== 'K') throw new AppError('QR_INVALID', 'This is not a GymOS check-in code');
    return withTenant(ctx, async (db) => {
      const secret = await branchesService.qrSecret(db, ctx.tenantId, parsed.subjectId);
      if (!secret) throw new AppError('QR_INVALID', 'This QR code is not valid for this gym');
      assertQr(verifyQr(parsed, secret, ctx.tenantId));
      if ((await locations.locationEnabled(db, ctx.tenantId, parsed.subjectId))?.enabled) {
        throw new AppError('CONFLICT', 'Use location and selfie check-in for this gym branch');
      }
      return checkInIn(db, {
        tenantId: ctx.tenantId,
        timezone: ctx.timezone,
        memberId: ctx.memberId!,
        branchId: parsed.subjectId,
        method: 'KIOSK_QR',
        recordedBy: null,
        kioskId: null,
      });
    });
  },

  /** Front desk / kiosk scans the member's personal QR. */
  scanMemberQr(
    scope: { tenantId: string; branchId: string; recordedBy: string | null; kioskId: string | null },
    qrPayload: string,
  ) {
    const parsed = parseQr(qrPayload);
    if (!parsed || parsed.kind !== 'M') throw new AppError('QR_INVALID', 'This is not a GymOS member code');
    assertQr(verifyQr(parsed, memberQrSecret(), scope.tenantId));
    return withTenant(scope.tenantId, async (db) => {
      const tenant = await tenantLookup.byId(scope.tenantId);
      return checkInIn(db, { ...scope, timezone: tenant!.timezone, memberId: parsed.subjectId, method: 'MEMBER_QR' });
    });
  },

  async staffScanMemberQr(ctx: TenantCtx, qrPayload: string, branchId?: string) {
    const branch = await withTenant(ctx, (db) => branchesService.resolveBranch(db, ctx, branchId));
    return this.scanMemberQr(
      { tenantId: ctx.tenantId, branchId: branch.id, recordedBy: ctx.userId, kioskId: null },
      qrPayload,
    );
  },

  manual(ctx: TenantCtx, memberId: string, branchId?: string) {
    return withTenant(ctx, async (db) => {
      const branch = await branchesService.resolveBranch(db, ctx, branchId);
      await membersService.getIn(db, ctx, memberId);
      return checkInIn(db, {
        tenantId: ctx.tenantId,
        timezone: ctx.timezone,
        memberId,
        branchId: branch.id,
        method: 'MANUAL',
        recordedBy: ctx.userId,
        kioskId: null,
      });
    });
  },

  memberQr(ctx: TenantCtx) {
    if (!ctx.memberId) throw new AppError('FORBIDDEN', 'Member profile not found');
    return buildMemberQr(ctx.tenantId, ctx.memberId);
  },

  list(ctx: TenantCtx, query: { memberId?: string; branchId?: string; date?: string; cursor?: string; limit: number }) {
    return withTenant(ctx, async (db) => {
      let from: string | undefined;
      let to: string | undefined;
      if (query.date) ({ from, to } = dayBounds(query.date, ctx.timezone));
      const rows = await attendanceRepo.list(db, ctx.tenantId, {
        ...query,
        from,
        to,
        branchScope: branchScope(ctx),
        cursor: decodeCursor(query.cursor),
      });
      return toPage(rows, query.limit);
    });
  },

  // ── kiosks ──
  listKiosks(ctx: TenantCtx) {
    return withTenant(ctx, (db) => attendanceRepo.listKiosks(db, ctx.tenantId));
  },

  createKiosk(ctx: TenantCtx, input: { name: string; branchId: string }) {
    return withTenant(ctx, async (db) => {
      await branchesService.resolveBranch(db, ctx, input.branchId);
      await entitlements.assertLimit(ctx.tenantId, 'max_kiosks', await attendanceRepo.countKiosks(db, ctx.tenantId));
      const kiosk = await attendanceRepo.insertKiosk(db, ctx.tenantId, { ...input, pairingCode: randomCode(8) });
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'kiosk.create',
        entityType: 'kiosk',
        entityId: kiosk.id,
      });
      return kiosk;
    });
  },

  repairKiosk(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      const code = randomCode(8);
      if (!(await attendanceRepo.newPairingCode(db, ctx.tenantId, id, code))) throw notFound('Kiosk');
      return { pairingCode: code };
    });
  },

  revokeKiosk(ctx: TenantCtx, id: string) {
    return withTenant(ctx, async (db) => {
      if (!(await attendanceRepo.revokeKiosk(db, ctx.tenantId, id))) throw notFound('Kiosk');
      await audit(db, ctx.actor, { tenantId: ctx.tenantId, action: 'kiosk.revoke', entityType: 'kiosk', entityId: id });
      return { revoked: true };
    });
  },

  /** Unauthenticated: a kiosk exchanges its one-time pairing code for a device token. */
  async pairKiosk(code: string, hostTenantId?: string) {
    const found = await attendanceRepo.findKioskByPairingCode(code, hostTenantId);
    if (!found) throw new AppError('VALIDATION_FAILED', 'Pairing code is invalid or expired');
    const token = randomToken();
    const paired = await withTenant(found.tenantId, (db) =>
      attendanceRepo.completePairing(db, found.tenantId, found.kioskId, code, sha256(token)),
    );
    if (!paired) throw new AppError('VALIDATION_FAILED', 'Pairing code is invalid or expired');
    const tenant = await tenantLookup.byId(found.tenantId);
    return { kioskToken: token, kioskName: paired.name, gymName: tenant?.name ?? '', branchId: paired.branchId };
  },

  kioskQr(kiosk: { id: string; tenantId: string; branchId: string }) {
    return withTenant(kiosk.tenantId, async (db) => {
      const secret = await branchesService.qrSecret(db, kiosk.tenantId, kiosk.branchId);
      if (!secret) throw new AppError('FORBIDDEN', 'Branch is inactive');
      if (!db.readOnly) await attendanceRepo.touchKiosk(db, kiosk.tenantId, kiosk.id);
      const branch = await branchesService.get(db, kiosk.tenantId, kiosk.branchId);
      const tenant = await tenantLookup.byId(kiosk.tenantId);
      return {
        ...buildKioskQr(secret, kiosk.tenantId, kiosk.branchId),
        gymName: tenant?.name ?? '',
        branchName: branch?.name ?? '',
      };
    });
  },

  checkInIn,
  countBetween: attendanceRepo.countBetween,
  byDay: attendanceRepo.byDay,
  byHour: attendanceRepo.byHour,
  memberDays: attendanceRepo.memberDays,
  recent: attendanceRepo.list,
};
