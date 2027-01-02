/**
 * Development seed: a vendor admin (no MFA, dev only) + a fully provisioned demo gym
 * "Iron Club" with an owner login, a front-desk user, members, memberships and payments.
 *
 *   npm run db:seed
 *
 * Logins printed at the end. Refuses to run in production.
 */
import { config } from '../config';
import { closePool } from './pool';
import { vendorDb, withTenant } from './sql';
import { drainJobs } from '../jobs/worker';
import { addDays, todayInTenant } from '../lib/dates';
import type { TenantCtx } from '../lib/context';
import { hashPassword } from '../lib/password';
import { createVendorAdmin } from '../scripts/create-vendor-admin';
import { authRepo } from '../modules/auth/auth.repo';
import { leadsService } from '../modules/leads/leads.service';
import { membersService } from '../modules/members/members.service';
import { membershipsService } from '../modules/memberships/memberships.service';
import { plansService } from '../modules/plans/plans.service';
import { staffService } from '../modules/staff/staff.service';
import { vendorService } from '../modules/vendor/vendor.service';
import { vendorRepo } from '../modules/vendor/vendor.repo';
import { DEFAULT_ROLE_PERMISSIONS } from '@gymos/shared';

const VENDOR = { email: 'vendor@gymos.local', password: 'VendorPass#2026' };
const OWNER = {
  email: 'owner@ironclub.local',
  phone: '+919811100001',
  password: 'OwnerPass#2026',
  name: 'Rohan Mehta',
};
const DESK = { email: 'desk@ironclub.local', phone: '+919811100002', password: 'DeskPass#2026', name: 'Priya Singh' };

const MEMBERS = [
  ['Aarav Sharma', '9876500001'],
  ['Diya Patel', '9876500002'],
  ['Kabir Verma', '9876500003'],
  ['Ananya Iyer', '9876500004'],
  ['Vihaan Gupta', '9876500005'],
  ['Ishita Reddy', '9876500006'],
  ['Arjun Nair', '9876500007'],
  ['Meera Joshi', '9876500008'],
] as const;

async function ensureStaff(
  tenantId: string,
  who: { email: string; phone: string; password: string; name: string },
  roleKey: string,
) {
  return withTenant(tenantId, async (db) => {
    let identity = await authRepo.findIdentityByEmail(db, who.email);
    if (!identity)
      identity = await authRepo.createIdentity(db, {
        email: who.email,
        phone: who.phone,
        phoneVerified: true,
        fullName: who.name,
        passwordHash: await hashPassword(who.password),
        emailVerified: true,
      });
    const user = await staffService.createFromInvitation(db, tenantId, {
      identityId: identity.id,
      roleKey,
      branchIds: [],
      allBranches: true,
    });
    if (roleKey === 'OWNER') await authRepo.setTenantOwner(db, tenantId, identity.id);
    return { identityId: identity.id, userId: user.id };
  });
}

async function main() {
  if (config.isProd) throw new Error('Refusing to seed production');

  await createVendorAdmin({ email: VENDOR.email, name: 'GymOS Admin', password: VENDOR.password, mfa: false });
  const vendor = await authRepo.findVendorByEmail(vendorDb(), VENDOR.email);
  const vctx = {
    vendorId: vendor!.id,
    role: 'SUPER_ADMIN' as const,
    actor: { type: 'VENDOR' as const, id: vendor!.id },
  };

  let tenantId = (await vendorService.listTenants({ q: 'ironclub' }))[0]?.id;
  if (!tenantId) {
    const created = await vendorService.createTenant(vctx, {
      name: 'Iron Club',
      legalName: 'Iron Club Fitness LLP',
      slug: 'ironclub',
      city: 'Delhi',
      stateCode: '07',
      timezone: 'Asia/Kolkata',
      ownerName: OWNER.name,
      ownerEmail: OWNER.email,
      ownerPhone: '+919811100001',
      planCode: 'GROWTH',
      trialDays: 30,
    });
    tenantId = created.id;
    await drainJobs(); // run provisioning now
  }
  const owner = await ensureStaff(tenantId, OWNER, 'OWNER');
  await ensureStaff(tenantId, DESK, 'FRONT_DESK');

  const fresh = await vendorRepo.getTenant(vendorDb(), tenantId);
  const ctx: TenantCtx = {
    tenantId,
    timezone: 'Asia/Kolkata',
    tenantName: fresh!.name,
    tenantSlug: fresh!.slug,
    userId: owner.userId,
    identityId: owner.identityId,
    kind: 'STAFF',
    memberId: null,
    permissions: DEFAULT_ROLE_PERMISSIONS.OWNER,
    allBranches: true,
    branchIds: [],
    actor: { type: 'SYSTEM', id: null },
  };

  const existing = await membersService.list(ctx, { limit: 1 });
  if (existing.data.length === 0) {
    const plans = await plansService.list(ctx, true);
    const monthly = plans.find((p) => p.name === 'Monthly')!;
    const quarterly = plans.find((p) => p.name === 'Quarterly')!;
    const today = todayInTenant('Asia/Kolkata');
    for (const [i, [name, phone]] of MEMBERS.entries()) {
      const m = await membersService.create(ctx, {
        fullName: name,
        phone: `+91${phone}`,
        source: 'WALK_IN',
        tags: i % 3 === 0 ? ['morning'] : [],
      });
      if (i === MEMBERS.length - 1) continue; // one member without a plan
      const plan = i % 2 === 0 ? quarterly : monthly;
      // Spread start dates so some expire soon and one already expired.
      const start = addDays(today, -[5, 25, 28, 80, 2, 40, 10][i]!);
      await membershipsService.assign(
        ctx,
        m.id,
        {
          planId: plan.id,
          startDate: start,
          discountPaise: i === 1 ? 10_000 : 0,
          payment:
            i === 3
              ? { amountPaise: Math.round(plan.pricePaise / 2), method: 'UPI', reference: 'UTR-DEMO-1' }
              : i === 5
                ? undefined
                : { amountPaise: plan.pricePaise - (i === 1 ? 10_000 : 0), method: i % 2 ? 'CASH' : 'UPI' },
        },
        null,
      );
    }
    await leadsService.create(ctx, {
      fullName: 'Neha Kapoor',
      phone: '+919876500101',
      source: 'INSTAGRAM',
      interest: 'Weight loss, evening batch',
    });
    await leadsService.create(ctx, {
      fullName: 'Rahul Desai',
      phone: '+919876500102',
      source: 'WALK_IN',
      interest: 'Asked about quarterly price',
      nextFollowUpAt: new Date(Date.now() - 3600_000).toISOString(),
    });
    await membershipsService.refreshStatuses(tenantId, today);
  }
  await drainJobs();

  console.log(`
✔ Seed complete

  Vendor console   http://vendor.localhost:5173/vendor-console   ${VENDOR.email} / ${VENDOR.password}   (MFA off – dev only)
  Gym (Iron Club)  http://ironclub.localhost:5173/admin          ${OWNER.email} / ${OWNER.password}
                                                     ${DESK.email} / ${DESK.password}  (front desk)
  Member app       phone 9876500001 … 9876500008, OTP is printed by the API (DEV_EXPOSE_OTP=true)
  Gym code         ${fresh!.gymCode}
`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closePool());
