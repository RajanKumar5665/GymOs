import { config } from '../src/config';
import { withPlatform } from '../src/db/sql';
import { authRepo } from '../src/modules/auth/auth.repo';
import { messaging } from '../src/integrations/messaging';
import { randomUUID } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { api, as, createGym, nextPhone, staffToken, vendorToken } from './helpers';

let token: string;
const platformToken = (request: ReturnType<ReturnType<typeof api>['get']>) =>
  request.set('Host', 'vendor.localhost').set('Authorization', `Bearer ${token}`);
const base = '/api/v1/platform';

function tenantInput() {
  const slug = `setup-${randomUUID().slice(0, 8)}`;
  return {
    slug,
    name: 'Onboarding Test Gym',
    ownerName: 'Owner Test',
    ownerEmail: `owner@${slug}.example`,
    ownerPhone: nextPhone(),
    planCode: 'BASIC',
    languages: ['en', 'hi'],
  };
}

function create(input: ReturnType<typeof tenantInput>, domain?: { kind: 'CUSTOM' | 'EMBED'; hostname: string }) {
  return platformToken(api().post(`${base}/tenants`)).send({ ...input, domain });
}

beforeAll(async () => {
  token = await vendorToken();
});

describe('platform onboarding and portal boundaries', () => {
  it('creates a free Vercel gym portal and keeps its routes scoped to that gym', async () => {
    const baseDomain = config.APP_BASE_DOMAIN;
    const host = 'gymos-test.vercel.app';
    const input = tenantInput();
    try {
      Object.assign(config, { APP_BASE_DOMAIN: host });
      await create(input).expect(201);
      const path = '/api/g/' + input.slug + '/v1';
      const portal = await api().get(path + '/public/portal').set('Host', host).expect(200);
      expect(portal.body.data).toMatchObject({ gym: input.slug, operator: false });
      await api().get(path + '/platform/tenants').set('Host', host).expect(404);
      await api().get(path + '/public/gym').set('Host', 'custom.example').expect(404);
    } finally {
      Object.assign(config, { APP_BASE_DOMAIN: baseDomain });
    }
  });

  it('gives the operator a working owner link in production without WhatsApp', async () => {
    const host = 'gymos-test.vercel.app';
    const input = tenantInput();
    const { APP_BASE_DOMAIN, WHATSAPP_ACCESS_TOKEN, DEV_EXPOSE_OTP, isProd } = config;
    messaging.setProvider({ send: () => Promise.reject(new Error('WhatsApp is not configured')) });
    try {
      Object.assign(config, {
        APP_BASE_DOMAIN: host,
        WHATSAPP_ACCESS_TOKEN: undefined,
        DEV_EXPOSE_OTP: false,
        isProd: true,
      });
      const id = (await create(input).expect(201)).body.data.id;
      const invitation = await platformToken(api().post(`${base}/tenants/${id}/super-admin/invitation`)).expect(201);
      expect(invitation.body.data.delivery).toBe('FAILED');
      const link = new URL(invitation.body.data.inviteUrl);
      expect(link.origin + link.pathname).toBe(`https://${host}/g/${input.slug}/admin/invite`);

      const auth = `/api/g/${input.slug}/v1/admin/auth`;
      const token = new URLSearchParams(link.hash.slice(1)).get('token');
      const preview = await api().get(`${auth}/invitations/${token}`).set('Host', host).expect(200);
      expect(preview.body.data.hasAccount).toBe(false);
      const password = 'OwnerChosenPass#1';
      expect(preview.body.data.mobile).toBe('••••••' + input.ownerPhone.slice(-4));
      const set = await api()
        .post(auth + '/set-password')
        .set('Host', host)
        .send({ token, password, acceptTerms: true })
        .expect(200);
      expect(set.body.data).toEqual({ passwordSet: true, mobile: input.ownerPhone });
      expect(set.headers['set-cookie']).toBeUndefined();
      await api()
        .post(auth + '/sign-in')
        .set('Host', host)
        .send({ email: input.ownerPhone.slice(3), password })
        .expect(200);
    } finally {
      Object.assign(config, { APP_BASE_DOMAIN, WHATSAPP_ACCESS_TOKEN, DEV_EXPOSE_OTP, isProd });
      messaging.setProvider({ send: () => Promise.resolve({ providerMessageId: 'test' }) });
    }
  });

  it('never creates an owner who cannot sign in with the invited mobile number', async () => {
    const invite = (id: string) => platformToken(api().post(`${base}/tenants/${id}/super-admin/invitation`));
    const open = async (input: ReturnType<typeof tenantInput>, password: string) => {
      const id = (await create(input).expect(201)).body.data.id;
      const link = new URL((await invite(id).expect(201)).body.data.inviteUrl);
      const token = new URLSearchParams(link.hash.slice(1)).get('token');
      return api()
        .post('/api/v1/admin/auth/set-password')
        .set('Host', `${input.slug}.localhost`)
        .send({ token, password, acceptTerms: true });
    };
    // A member account without a password cannot be claimed through a hand-shared link.
    const member = tenantInput();
    await withPlatform((db) => authRepo.createIdentity(db, { phone: member.ownerPhone, fullName: 'Member' }));
    const blocked = await create(member).expect(201);
    expect((await invite(blocked.body.data.id)).body.error.code).toBe('CONFLICT');

    // A second gym with the same mobile and a new email joins the account after its password is proven.
    const first = tenantInput();
    expect((await open(first, 'FirstGymPass#1')).status).toBe(200);
    const second = { ...tenantInput(), ownerPhone: first.ownerPhone };
    expect((await open(second, 'SomethingElse#1')).body.error.code).toBe('INVALID_CREDENTIALS');
    const third = { ...tenantInput(), ownerPhone: first.ownerPhone };
    expect((await open(third, 'FirstGymPass#1')).status).toBe(200);
    await api()
      .post('/api/v1/admin/auth/sign-in')
      .set('Host', `${third.slug}.localhost`)
      .send({ email: first.ownerPhone, password: 'FirstGymPass#1' })
      .expect(200);
  });

  it('includes legacy trial gyms in the Live dashboard drill-down', async () => {
    const gym = await createGym();
    const listed = await platformToken(api().get(`${base}/tenants`))
      .query({ q: gym.slug, status: 'LIVE' })
      .expect(200);
    expect(listed.body.data).toEqual([expect.objectContaining({ id: gym.id, status: 'TRIAL' })]);
    const paused = await platformToken(api().get(`${base}/tenants`))
      .query({ q: gym.slug, status: 'PAUSED' })
      .expect(200);
    expect(paused.body.data).toEqual([]);
  });

  it('provisions atomically, resumes setup by ID, and enforces domain and lifecycle rules', async () => {
    const input = tenantInput();
    const response = await create(input).expect(201);
    const id = response.body.data.id;
    const host = `${input.slug}.localhost`;
    expect(response.body.data.lifecycle).toBe('SETUP');
    expect(response.body.data.languages).toEqual(['en', 'hi']);
    expect(response.body.data.modules.find((module: { key: string }) => module.key === 'members').effective).toBe(
      'DISABLED',
    );
    expect((await create(input)).status).toBe(409);
    const listed = await platformToken(api().get(`${base}/tenants`))
      .query({ q: input.slug, status: 'SETUP', limit: 1 })
      .expect(200);
    expect(listed.body.data.map((row: { id: string }) => row.id)).toEqual([id]);
    expect(listed.body.data[0].ownerEmail).toBeUndefined();
    await platformToken(api().put(`${base}/tenants/${id}/modules`))
      .send({
        overrides: [{ moduleKey: 'attendance', state: 'ENABLED' }],
      })
      .expect(400);
    await platformToken(api().put(`${base}/tenants/${id}/modules`))
      .send({
        overrides: [
          { moduleKey: 'members', state: 'ENABLED' },
          { moduleKey: 'attendance', state: 'ENABLED' },
        ],
      })
      .expect(200);

    const status = (status: string, revision: number) =>
      platformToken(api().post(`${base}/tenants/${id}/status`)).send({ status, revision });
    await status('LIVE', 0).expect(409);
    await status('TEST', 0).expect(200);
    await status('LIVE', 0).expect(409);
    await status('LIVE', 1).expect(409);
    const invite = () => platformToken(api().post(`${base}/tenants/${id}/super-admin/invitation`)).expect(201);
    const first = new URL((await invite()).body.data.inviteUrl);
    const second = new URL((await invite()).body.data.inviteUrl);
    expect(second.hostname).toBe(host);
    expect(second.pathname).toBe('/admin/invite');
    const inviteToken = (url: URL) => new URLSearchParams(url.hash.slice(1)).get('token');
    const password = 'TestingPassword#1';
    const acceptance = (invite: URL, tenantHost = host) =>
      api()
        .post('/api/v1/admin/auth/set-password')
        .set('Host', tenantHost)
        .send({ token: inviteToken(invite), fullName: input.ownerName, password, acceptTerms: true });
    expect((await acceptance(first)).status).toBeGreaterThanOrEqual(400);
    await acceptance(second, 'vendor.localhost').expect(404);
    const activated = await acceptance(second).expect(200);
    expect(activated.body.data.passwordSet).toBe(true);
    expect((await acceptance(second)).status).toBeGreaterThanOrEqual(400);

    const login = await api()
      .post('/api/v1/admin/auth/sign-in')
      .set('Host', host)
      .send({ email: input.ownerPhone, password })
      .expect(200);
    const staff = login.body.data.accessToken;
    const cookies: unknown = login.headers['set-cookie'];
    const staffCookie = Array.isArray(cookies) ? String(cookies[0] ?? '') : '';
    expect(staffCookie).toContain('Path=/api/v1/admin/auth');
    const refreshCookie = staffCookie?.split(';')[0] ?? '';
    await as({ host }, staff).get('/admin/auth/me').expect(200);
    await as({ host }, staff).get('/me/auth/me').expect(403);
    await as({ host }, token).get('/admin/auth/me').expect(401);
    await api()
      .get('/api/v1/admin/auth/me')
      .set('Host', 'localhost')
      .set('X-Forwarded-Host', host)
      .set('Authorization', `Bearer ${staff}`)
      .expect(404);
    await api().post('/api/v1/admin/auth/refresh').set('Host', 'localhost').set('Cookie', refreshCookie).expect(401);
    await api()
      .get('/api/v1/public/gym')
      .set('Host', host)
      .expect(200)
      .expect(({ body }) => expect(body.data.name).toBe(input.name));
    for (const code of ['RESTORE', 'HANDOVER']) {
      await platformToken(api().post(`${base}/tenants/${id}/go-live/checks`))
        .send({ code, evidence: 'Verified in acceptance testing' })
        .expect(200);
    }
    await status('LIVE', 1).expect(200);
    await api()
      .get('/api/v1/public/gym')
      .set('Host', host)
      .expect(200)
      .expect(({ body }) => expect(body.data.name).toBe(input.name));
    const trainer = await staffToken({ id, host }, 'TRAINER');
    await as({ host }, trainer).get('/admin/master-lists').expect(200);
    await as({ host }, trainer)
      .put('/admin/master-lists/MEMBER_TAG/values/VIP', { labels: { en: 'Changed' } })
      .expect(403);
    const logout = api().post('/api/v1/admin/auth/sign-out').set('Host', host).set('Cookie', refreshCookie);
    await logout.expect(200);
    await as({ host }, staff).get('/admin/auth/me').expect(401);
  });

  it('reserves custom and embed domains and blocks unverified hostnames and handover', async () => {
    const input = tenantInput();
    const hostname = `${input.slug}.gym-example.test`;
    const setup = await create(input, { kind: 'CUSTOM', hostname }).expect(201);
    const id = setup.body.data.id;
    await create(tenantInput(), { kind: 'EMBED', hostname }).expect(409);
    const embed = await create(tenantInput(), { kind: 'EMBED', hostname: `embed-${hostname}` }).expect(201);
    expect(embed.body.data.domain.kind).toBe('EMBED');
    expect(embed.body.data.domain.renewalOwner).toBe('TENANT');
    await platformToken(api().post(`${base}/tenants/${id}/status`))
      .send({ status: 'TEST', revision: 0 })
      .expect(409);
    await platformToken(api().post(`${base}/tenants/${id}/super-admin/invitation`)).expect(409);
    await api()
      .post('/api/v1/admin/auth/sign-in')
      .set('Host', hostname)
      .send({ email: input.ownerEmail, password: 'UnverifiedPassword' })
      .expect(404);
    const expectedRecord = setup.body.data.domain.verificationCode;
    const embedRecord = embed.body.data.domain.verificationCode;
    const dns = vi
      .spyOn(Resolver.prototype, 'resolveTxt')
      .mockImplementation(async (name) => [[name.includes('embed-') ? embedRecord : expectedRecord]]);
    try {
      for (const [tenantId, tenantHostname] of [
        [id, hostname],
        [embed.body.data.id, `embed-${hostname}`],
      ]) {
        await platformToken(api().post(`${base}/tenants/${tenantId}/sites/verify`)).expect(200);
        const invitation = await platformToken(api().post(`${base}/tenants/${tenantId}/super-admin/invitation`)).expect(
          201,
        );
        const url = new URL(invitation.body.data.inviteUrl);
        expect(url.origin).toBe(`https://${tenantHostname}`);
        await platformToken(api().post(`${base}/tenants/${tenantId}/status`))
          .send({ status: 'TEST', revision: 0 })
          .expect(200);
      }
    } finally {
      dns.mockRestore();
    }
  });

  it('keeps template changes additive and restricts engine-backed codes', async () => {
    const start = await create(tenantInput()).expect(201);
    const id = start.body.data.id;
    const value = { labels: { en: 'New member tag', hi: 'सदस्य' }, active: true, sortOrder: 10 };
    await platformToken(api().put(`${base}/master-templates/MEMBER_SOURCE/values/INVALID_CODE`))
      .send(value)
      .expect(400);
    await platformToken(api().put(`${base}/master-templates/MEMBER_TAG/values/NEW_TAG`))
      .send(value)
      .expect(200);
    const sync = () => platformToken(api().post(`${base}/tenants/${id}/master-lists/sync`)).expect(200);
    expect((await sync()).body.data.added).toBe(1);
    expect((await sync()).body.data.added).toBe(0);
  });
});
