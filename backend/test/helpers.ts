/**
 * Test factories. Everything goes through real services + HTTP so tests exercise the same paths
 * as production (RLS, guards, validation).
 */
import request from 'supertest';
import { createApp } from '../src/app';
import { withPlatform, withTenant, platformDb, vendorDb } from '../src/db/sql';
import { drainJobs } from '../src/jobs/worker';
import { randomCode } from '../src/lib/crypto';
import { hashPassword } from '../src/lib/password';
import { authRepo } from '../src/modules/auth/auth.repo';
import { staffService } from '../src/modules/staff/staff.service';
import { vendorService } from '../src/modules/vendor/vendor.service';
import { createVendorAdmin } from '../src/scripts/create-vendor-admin';

export const app = createApp();
export const api = () => request(app);

let vendorCtx: { vendorId: string; role: 'SUPER_ADMIN'; actor: { type: 'VENDOR'; id: string } } | null = null;
export const VENDOR = { email: 'vendor@test.local', password: 'VendorTestPass#1' };

export async function vendor() {
  if (!vendorCtx) {
    await createVendorAdmin({ email: VENDOR.email, name: 'Test Vendor', password: VENDOR.password, mfa: false });
    const v = await authRepo.findVendorByEmail(vendorDb(), VENDOR.email);
    vendorCtx = { vendorId: v!.id, role: 'SUPER_ADMIN', actor: { type: 'VENDOR', id: v!.id } };
  }
  return vendorCtx;
}

export async function vendorToken(): Promise<string> {
  await vendor();
  const res = await api().post('/api/v1/vendor/auth/login').set('Host', 'vendor.localhost').send(VENDOR).expect(200);
  return res.body.data.accessToken;
}

export interface TestGym {
  id: string;
  slug: string;
  host: string;
  gymCode: string;
  ownerToken: string;
}

const PASSWORD = 'StaffTestPass#1';

/** Provision a gym through the vendor service + job worker, then log the owner in. */
export async function createGym(opts: { planCode?: string; slug?: string } = {}): Promise<TestGym> {
  const ctx = await vendor();
  const slug = opts.slug ?? `gym${randomCode(6).toLowerCase()}`.replace(/[^a-z0-9]/g, 'x');
  const t = await vendorService.createTenant(ctx, {
    name: `Gym ${slug}`,
    slug,
    timezone: 'Asia/Kolkata',
    ownerName: 'Owner',
    ownerEmail: `owner@${slug}.test`,
    planCode: opts.planCode ?? 'BUSINESS',
    trialDays: 14,
  });
  await drainJobs();
  const gym = { id: t.id, slug, host: `${slug}.localhost`, gymCode: t.gymCode, ownerToken: '' };
  gym.ownerToken = await staffToken(gym, 'OWNER', `owner@${slug}.test`);
  return gym;
}

/** Create (or reuse) a staff login with the given role and return an access token. */
export async function staffToken(
  gym: Pick<TestGym, 'id' | 'host'>,
  roleKey: string,
  email = `${roleKey.toLowerCase()}-${randomCode(4).toLowerCase()}@${gym.host}`,
): Promise<string> {
  await withTenant(gym.id, async (db) => {
    let identity = await authRepo.findIdentityByEmail(db, email);
    if (!identity)
      identity = await authRepo.createIdentity(db, {
        email,
        fullName: roleKey,
        passwordHash: await hashPassword(PASSWORD),
        emailVerified: true,
      });
    const branchIds = (await db.many<{ id: string }>('SELECT id FROM gym.branches WHERE tenant_id = $1', [gym.id])).map(
      (b) => b.id,
    );
    await staffService.createFromInvitation(db, gym.id, {
      identityId: identity.id,
      roleKey,
      branchIds,
      allBranches: roleKey === 'OWNER' || roleKey === 'MANAGER',
    });
  });
  const res = await api().post('/api/v1/auth/login').set('Host', gym.host).send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${JSON.stringify(res.body)}`);
  return res.body.data.accessToken;
}

/** Helper bound to a gym host + token. */
export function as(gym: Pick<TestGym, 'host'>, token: string) {
  const auth = (r: request.Test) => r.set('Host', gym.host).set('Authorization', `Bearer ${token}`);
  return {
    get: (url: string) => auth(api().get(`/api/v1${url}`)),
    post: (url: string, body?: object) => auth(api().post(`/api/v1${url}`)).send(body ?? {}),
    patch: (url: string, body?: object) => auth(api().patch(`/api/v1${url}`)).send(body ?? {}),
    put: (url: string, body?: object) => auth(api().put(`/api/v1${url}`)).send(body ?? {}),
    delete: (url: string) => auth(api().delete(`/api/v1${url}`)),
  };
}

let phoneSeq = 0;
export function nextPhone(): string {
  phoneSeq++;
  return `+9190${String(Date.now()).slice(-4)}${String(phoneSeq).padStart(4, '0')}`;
}

export async function createMember(gym: TestGym, name = 'Test Member') {
  const res = await as(gym, gym.ownerToken).post('/gym/members', { fullName: name, phone: nextPhone() });
  if (res.status !== 201) throw new Error(`create member failed: ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; phone: string; fullName: string };
}

export async function firstPlan(gym: TestGym, name = 'Monthly') {
  const res = await as(gym, gym.ownerToken).get('/gym/membership-plans');
  return (res.body.data as { id: string; name: string; pricePaise: number }[]).find((p) => p.name === name)!;
}

/** Member mobile login: OTP → enroll with gym code → member token. */
export async function memberToken(gym: TestGym, phone: string, name = 'App Member'): Promise<string> {
  const otp = await api().post('/api/v1/auth/otp/request').send({ phone }).expect(200);
  const verify = await api()
    .post('/api/v1/auth/otp/verify')
    .set('X-Client', 'mobile')
    .send({ phone, code: otp.body.data.devCode })
    .expect(200);
  const enroll = await api()
    .post('/api/v1/member/enroll')
    .set('Authorization', `Bearer ${verify.body.data.accessToken}`)
    .set('X-Client', 'mobile')
    .send({ gymCode: gym.gymCode, fullName: name });
  if (enroll.status !== 201) throw new Error(`enroll failed: ${JSON.stringify(enroll.body)}`);
  return enroll.body.data.accessToken;
}

export { withPlatform, withTenant, drainJobs };
