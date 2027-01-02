/**
 * Vendor console: create / configure / suspend gyms.
 * Creation is async: the tenant row is written as PROVISIONING and a job does the rest.
 */
import type { CreateTenantInput, TenantDetail, TenantOnboardingInput } from '@gymos/shared';
import { config } from '../../config';
import { initializeTenant, isUniqueViolation, platformDb, vendorDb, withVendor, withTenant } from '../../db/sql';
import { queueRepo } from '../../jobs/queue.repo';
import type { VendorCtx } from '../../lib/context';
import { randomCode, randomToken } from '../../lib/crypto';
import { addDays, todayInTenant } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import { audit } from '../platform/audit.repo';
import { findInvitee } from '../auth/invitee';
import { entitlements } from '../platform/entitlements.repo';
import { tenantLookup } from '../platform/tenant-lookup.repo';
import { staffService } from '../staff/staff.service';
import { seedTenantDefaults } from './tenant-defaults.service';
import { vendorRepo } from './vendor.repo';

export const vendorService = {
  stats() {
    return vendorRepo.stats(vendorDb());
  },

  listTenants(f: { q?: string; status?: string; before?: string; limit?: number }) {
    return vendorRepo.listTenants(vendorDb(), f);
  },

  async getTenant(id: string): Promise<TenantDetail> {
    const db = vendorDb();
    const t = await vendorRepo.getTenant(db, id);
    if (!t) throw notFound('Gym');
    const [modules, invitations, provisioning, domain] = await Promise.all([
      entitlements.list(id, db),
      vendorRepo.invitations(db, id),
      vendorRepo.provisioning(db, id),
      vendorRepo.domain(db, id),
    ]);
    return { ...t, modules, invitations, provisioning, domain };
  },

  async createTenant(
    ctx: VendorCtx,
    input: CreateTenantInput,
    onboarding?: Pick<TenantOnboardingInput, 'domain' | 'languages'>,
  ) {
    if (config.reservedSlugs.has(input.slug)) throw new AppError('SLUG_RESERVED', `"${input.slug}" is reserved`);
    if (config.isProd && !input.ownerPhone)
      throw new AppError('VALIDATION_FAILED', 'Enter the gym super admin WhatsApp number');
    const domain = onboarding?.domain;
    const managed = !domain || domain.kind === 'SUBDOMAIN';
    const hostname = managed ? `${input.slug}.${config.APP_BASE_DOMAIN}` : domain.hostname;
    if (hostname === new URL(config.VENDOR_WEB_URL).hostname)
      throw new AppError('SLUG_RESERVED', 'This address is reserved for the operator console');
    if (!managed && (hostname === config.APP_BASE_DOMAIN || hostname.endsWith(`.${config.APP_BASE_DOMAIN}`))) {
      throw new AppError('VALIDATION_FAILED', 'Custom and embedded domains must be outside the managed GymOS domain');
    }
    const id = await withVendor(async (db) => {
      const plan = await vendorRepo.planByCode(db, input.planCode);
      if (!plan) throw new AppError('VALIDATION_FAILED', 'Unknown plan');
      let gymCode = randomCode(6);
      for (let i = 0; ; i++) {
        const taken = await vendorRepo.slugOrCodeTaken(db, input.slug, gymCode);
        if (taken.slug) throw new AppError('SLUG_TAKEN', `${input.slug}.${config.APP_BASE_DOMAIN} is already taken`);
        if (!taken.code) break;
        if (i > 5) throw new Error('Could not allocate a gym code');
        gymCode = randomCode(6);
      }
      const { id } = await vendorRepo.insertTenant(db, {
        ...input,
        gymCode,
        createdBy: ctx.vendorId,
        languages: onboarding?.languages,
      });
      await vendorRepo.insertDomain(
        db,
        id,
        hostname,
        domain?.kind,
        managed ? 'PLATFORM' : domain.renewalOwner,
        managed ? null : randomToken(),
      );
      await vendorRepo.insertDbConfig(db, id);
      const today = todayInTenant(input.timezone);
      const trial = input.trialDays > 0;
      await vendorRepo.insertSubscription(db, {
        tenantId: id,
        planId: plan.id,
        status: trial ? 'TRIAL' : 'ACTIVE',
        start: today,
        end: addDays(today, trial ? input.trialDays : 30),
        trialEndsAt: trial ? addDays(today, input.trialDays) : null,
      });
      if (onboarding) {
        await initializeTenant(db, id, ctx.vendorId, (tenantDb) => seedTenantDefaults(tenantDb, { ...input, id }));
        await vendorRepo.disableOptionalModules(db, id);
        await vendorRepo.upsertProvisioningStep(db, id, 'provision', 'SUCCEEDED');
      } else {
        await vendorRepo.upsertProvisioningStep(db, id, 'provision', 'QUEUED');
        await queueRepo.enqueue(
          db,
          'tenant.provision',
          { tenantId: id },
          { tenantId: id, dedupeKey: `provision:${id}:1` },
        );
      }
      await audit(db, ctx.actor, {
        tenantId: id,
        action: 'tenant.create',
        entityType: 'tenant',
        entityId: id,
        after: { slug: input.slug, domain: hostname, planCode: input.planCode },
      });
      return id;
    }).catch((error: unknown) => {
      if (isUniqueViolation(error)) throw new AppError('CONFLICT', 'This gym address or slug is already registered');
      throw error;
    });
    return this.getTenant(id);
  },

  async retryProvisioning(ctx: VendorCtx, id: string) {
    await withVendor(async (db) => {
      const t = await vendorRepo.getTenant(db, id);
      if (!t) throw notFound('Gym');
      if (t.status !== 'PROVISIONING_FAILED' && t.status !== 'PROVISIONING')
        throw new AppError('CONFLICT', 'This gym is already provisioned');
      await vendorRepo.setStatus(db, id, 'PROVISIONING', null);
      await vendorRepo.upsertProvisioningStep(db, id, 'provision', 'QUEUED');
      await queueRepo.enqueue(
        db,
        'tenant.provision',
        { tenantId: id },
        { tenantId: id, dedupeKey: `provision:${id}:${Date.now()}` },
      );
      await audit(db, ctx.actor, {
        tenantId: id,
        action: 'tenant.provision.retry',
        entityType: 'tenant',
        entityId: id,
      });
    });
    tenantLookup.invalidate({ id });
    return this.getTenant(id);
  },

  async updateTenant(ctx: VendorCtx, id: string, patch: { name?: string; legalName?: string; city?: string }) {
    await withVendor(async (db) => {
      const before = await vendorRepo.getTenant(db, id);
      if (!before) throw notFound('Gym');
      await vendorRepo.updateTenant(db, id, patch);
      await audit(db, ctx.actor, {
        tenantId: id,
        action: 'tenant.update',
        entityType: 'tenant',
        entityId: id,
        after: patch,
      });
    });
    tenantLookup.invalidate({ id });
    return this.getTenant(id);
  },

  async setStatus(ctx: VendorCtx, id: string, status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED', reason: string) {
    await withVendor(async (db) => {
      const t = await vendorRepo.getTenant(db, id);
      if (!t) throw notFound('Gym');
      if (t.lifecycle) throw new AppError('CONFLICT', 'Use the onboarding lifecycle for this gym');
      if (t.status === 'PROVISIONING' || t.status === 'PROVISIONING_FAILED')
        throw new AppError('CONFLICT', 'Finish provisioning first');
      // "ACTIVE" means "restore": back to TRIAL if the subscription is still a trial.
      let next: string = status;
      if (status === 'ACTIVE')
        next = (await vendorRepo.liveSubscription(db, id))?.status === 'TRIAL' ? 'TRIAL' : 'ACTIVE';
      await vendorRepo.setStatus(db, id, next, reason);
      await audit(db, ctx.actor, {
        tenantId: id,
        action: `tenant.${status.toLowerCase()}`,
        entityType: 'tenant',
        entityId: id,
        before: { status: t.status },
        after: { status: next, reason },
      });
    });
    tenantLookup.invalidate({ id });
    return this.getTenant(id);
  },

  async inviteOwner(ctx: VendorCtx, id: string) {
    const t = await vendorRepo.getTenant(vendorDb(), id);
    if (!t) throw notFound('Gym');
    if (t.status === 'PROVISIONING' || t.status === 'PROVISIONING_FAILED')
      throw new AppError('CONFLICT', 'Gym is still provisioning');
    const domain = await vendorRepo.domain(vendorDb(), id);
    if (t.lifecycle && domain?.kind !== 'SUBDOMAIN' && !domain?.verifiedAt)
      throw new AppError('CONFLICT', 'Verify the gym address before issuing an invitation');
    if (t.lifecycle === 'CLOSED') throw new AppError('CONFLICT', 'This gym is closed');
    const { invite, owner } = await withTenant(id, async (db) => {
      await vendorRepo.lockTenant(db.control ?? db, id);
      const owner = await vendorRepo.firstOwner(db.control ?? db, id);
      if (config.isProd && !owner.phone)
        throw new AppError('VALIDATION_FAILED', 'Add the owner mobile number before inviting');
      // Surface a mobile number clash here, where the operator can still correct it.
      await findInvitee(platformDb(), { ...owner, roleKey: 'OWNER' });
      const created = await staffService.createInvitation(
        db,
        id,
        { email: owner.email, fullName: owner.fullName, phone: owner.phone, roleKey: 'OWNER' },
        { type: 'VENDOR', id: ctx.vendorId },
      );
      await audit(db, ctx.actor, {
        tenantId: id,
        action: 'owner.invite',
        entityType: 'invitation',
        entityId: created.id,
      });
      return { invite: created, owner };
    });
    const link = await staffService.sendInvitation({
      phone: owner.phone,
      name: owner.fullName,
      roleKey: 'OWNER',
      tenantSlug: t.slug,
      tenantName: t.name,
      token: invite.token,
      tenantHostname: t.lifecycle ? domain?.hostname : undefined,
    });
    return {
      id: invite.id,
      expiresAt: invite.expiresAt,
      delivery: link.delivery,
      // The operator can share this directly when WhatsApp is not configured or rejects the message.
      inviteUrl: link.url,
    };
  },

  firstOwner: (id: string) => vendorRepo.firstOwner(vendorDb(), id),

  updateFirstOwner(ctx: VendorCtx, id: string, owner: { fullName: string; email: string; phone?: string }) {
    return withVendor(async (db) => {
      await vendorRepo.lockTenant(db, id);
      if (!(await vendorRepo.updateFirstOwner(db, id, owner)))
        throw new AppError('CONFLICT', 'This gym has already completed owner handover or closed');
      await audit(db, ctx.actor, { tenantId: id, action: 'owner.contact.update', entityType: 'tenant', entityId: id });
      return vendorRepo.firstOwner(db, id);
    });
  },

  async setModuleOverrides(
    ctx: VendorCtx,
    id: string,
    overrides: { moduleKey: string; state: 'ENABLED' | 'DISABLED' | null }[],
  ) {
    await withVendor(async (db) => {
      if (!(await vendorRepo.getTenant(db, id))) throw notFound('Gym');
      await vendorRepo.lockTenant(db, id);
      for (const o of overrides) {
        if (o.state) await vendorRepo.upsertModuleOverride(db, id, o.moduleKey, o.state);
        else await vendorRepo.deleteModuleOverride(db, id, o.moduleKey);
      }
      const unmet = await vendorRepo.unmetDependencies(db, id);
      if (unmet.length) throw new AppError('VALIDATION_FAILED', 'Enable the required modules together', { unmet });
      await audit(db, ctx.actor, {
        tenantId: id,
        action: 'tenant.modules',
        entityType: 'tenant',
        entityId: id,
        after: overrides,
      });
    });
    entitlements.invalidate(id);
    return this.getTenant(id);
  },

  async changePlan(ctx: VendorCtx, id: string, planCode: string) {
    await withVendor(async (db) => {
      const t = await vendorRepo.getTenant(db, id);
      if (!t) throw notFound('Gym');
      const plan = await vendorRepo.planByCode(db, planCode);
      if (!plan) throw new AppError('VALIDATION_FAILED', 'Unknown plan');
      const live = await vendorRepo.liveSubscription(db, id);
      const today = todayInTenant(t.timezone);
      await vendorRepo.endLiveSubscription(db, id);
      const trial = live?.status === 'TRIAL' && !!live.trialEndsAt && live.trialEndsAt >= today;
      await vendorRepo.insertSubscription(db, {
        tenantId: id,
        planId: plan.id,
        status: trial ? 'TRIAL' : 'ACTIVE',
        start: today,
        end: trial ? live!.trialEndsAt! : addDays(today, 30),
        trialEndsAt: trial ? live!.trialEndsAt : null,
      });
      await audit(db, ctx.actor, {
        tenantId: id,
        action: 'tenant.plan.change',
        entityType: 'tenant',
        entityId: id,
        before: { plan: t.planCode },
        after: { plan: planCode },
      });
    });
    entitlements.invalidate(id);
    return this.getTenant(id);
  },

  plans() {
    return vendorRepo.plans(vendorDb());
  },

  auditLogs(f: { tenantId?: string; limit: number; before?: number }) {
    return vendorRepo.auditLogs(vendorDb(), f);
  },

  // used by provisioning
  setStatusRaw: (id: string, status: string, reason: string | null) =>
    withVendor((db) => vendorRepo.setStatus(db, id, status, reason)),
  stepStatus: (id: string, step: string, status: string, error: string | null = null) =>
    withVendor((db) => vendorRepo.upsertProvisioningStep(db, id, step, status, error)),
  tenantRow: (id: string) => vendorRepo.getTenant(vendorDb(), id),
  liveSubscription: (id: string) => vendorRepo.liveSubscription(vendorDb(), id),
};
