import { Resolver } from 'node:dns/promises';
import type { TenantLifecycle } from '@gymos/shared';
import { vendorDb, withVendor, type Db } from '../../db/sql';
import type { VendorCtx } from '../../lib/context';
import { AppError } from '../../lib/errors';
import { audit } from '../platform/audit.repo';
import { tenantLookup } from '../platform/tenant-lookup.repo';
import { onboardingRepo as repo, type ManualCheck } from './onboarding.repo';
import { paymentSetupRepo } from './payment-setup.repo';

const transitions: Record<TenantLifecycle, readonly TenantLifecycle[]> = {
  SETUP: ['TEST', 'CLOSED'],
  TEST: ['LIVE', 'PAUSED', 'CLOSED'],
  LIVE: ['PAUSED', 'CLOSED'],
  PAUSED: ['LIVE', 'TEST', 'CLOSED'],
  CLOSED: [],
};

async function getChecklist(db: Db, id: string) {
  const state = await repo.state(db, id);
  const manual = await repo.manual(db, id);
  const payments = await paymentSetupRepo.get(db, id);
  const evidence = (code: ManualCheck) => manual.find((item) => item.code === code)?.evidence;
  const checks = [
    {
      code: 'DOMAIN',
      label: 'Primary address verified',
      mode: 'AUTOMATIC',
      requiredFor: ['TEST', 'LIVE'],
      ready: state.domainVerified,
    },
    {
      code: 'OWNER_ACCESS',
      label: 'Owner accepted the invitation and signed in',
      mode: 'AUTOMATIC',
      requiredFor: ['LIVE'],
      ready: state.ownerAccepted && state.ownerSignedIn,
    },
    {
      code: 'PAYMENTS',
      label: 'Payment provider verified when enabled',
      mode: 'AUTOMATIC',
      requiredFor: ['LIVE'],
      ready: !payments.enabled || payments.result === 'ACCEPTED',
    },
    {
      code: 'LEGAL_NAME',
      label: 'Legal name entered',
      mode: 'AUTOMATIC',
      requiredFor: [],
      ready: state.legalNameRecorded,
    },
    {
      code: 'OWNER_MOBILE',
      label: 'Owner mobile recorded',
      mode: 'AUTOMATIC',
      requiredFor: [],
      ready: state.ownerMobileRecorded,
    },
    ...(
      [
        { code: 'RESTORE', label: 'Restore drill verified' },
        { code: 'HANDOVER', label: 'Owner handover and enabled integrations verified' },
      ] as const
    ).map((item) => ({
      ...item,
      mode: 'MANUAL',
      requiredFor: ['LIVE'],
      ready: !!evidence(item.code),
      evidence: evidence(item.code),
    })),
  ];
  return { ...state, checks, transitions: state.lifecycle ? transitions[state.lifecycle] : [] };
}

export const onboardingService = {
  dashboard: () => repo.dashboard(vendorDb()),
  checklist: (id: string) => withVendor((db) => getChecklist(db, id)),
  async record(ctx: VendorCtx, id: string, code: ManualCheck, evidence: string) {
    return withVendor(async (db) => {
      await repo.lock(db, id);
      const state = await repo.state(db, id);
      if (!state.lifecycle || state.lifecycle === 'CLOSED')
        throw new AppError('CONFLICT', 'This gym has no editable go-live checklist');
      await repo.record(db, id, code, evidence, ctx.vendorId);
      await audit(db, ctx.actor, { tenantId: id, action: 'tenant.readiness.record', after: { code, evidence } });
      return getChecklist(db, id);
    });
  },
  async verifyDomain(ctx: VendorCtx, id: string) {
    const state = await repo.state(vendorDb(), id);
    if (state.domainVerified) return this.checklist(id);
    const resolver = new Resolver({ timeout: 2400, tries: 2 });
    const expected = state.verificationCode;
    const records = await resolver.resolveTxt(`_gymos-verification.${state.hostname}`).catch(() => []);
    if (!expected || !records.some((entry) => entry.join('') === expected)) {
      throw new AppError('CONFLICT', 'The required domain verification TXT record was not found');
    }
    return withVendor(async (db) => {
      await repo.lock(db, id);
      if (!(await repo.verifyDomain(db, id, state.hostname, expected)))
        throw new AppError('CONFLICT', 'The gym address changed. Reload and verify it again.');
      await audit(db, ctx.actor, { tenantId: id, action: 'tenant.site.verify', after: { hostname: state.hostname } });
      return getChecklist(db, id);
    });
  },
  async setStatus(ctx: VendorCtx, id: string, input: { status: TenantLifecycle; revision: number; reason?: string }) {
    const result = await withVendor(async (db) => {
      await repo.lock(db, id);
      const state = await getChecklist(db, id);
      if (state.revision !== input.revision)
        throw new AppError('CONFLICT', 'The status changed. Reload the checklist.');
      if (!state.transitions.includes(input.status))
        throw new AppError('CONFLICT', 'This status change is unavailable');
      const blockers = state.checks.filter((check) => check.requiredFor.includes(input.status) && !check.ready);
      if (blockers.length) throw new AppError('CONFLICT', 'Complete the required checklist items', { blockers });
      await repo.transition(db, id, input.revision, input.status, input.reason ?? null);
      await audit(db, ctx.actor, {
        tenantId: id,
        action: 'tenant.lifecycle.transition',
        before: { status: state.lifecycle },
        after: { status: input.status, reason: input.reason },
      });
      return getChecklist(db, id);
    });
    tenantLookup.invalidate({ id });
    return result;
  },
};
