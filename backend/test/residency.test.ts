import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { todayInTenant } from '../src/lib/dates';
import { migrate } from '../src/db/migrate';
import { platformDb, vendorDb } from '../src/db/sql';
import { relayTenantOutbox } from '../src/jobs/residency-outbox';
import { createVendorAdmin } from '../src/scripts/create-vendor-admin';
import { api, as, createGym, createMember, drainJobs, firstPlan, memberToken, vendorToken } from './helpers';

const profile = config.residencyProfiles.get('residency-test');
if (profile?.provisioningUrl) {
  for (const address of [profile.provisioningUrl, profile.servingUrl]) {
    const url = new URL(address);
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      !/^\/gymos_residency_test_[a-z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error('The residency test needs a disposable local gymos_residency_test_* database');
    }
  }
}
const base = '/api/v1/platform';
const vendorHost = 'vendor.localhost';

describe('dedicated tenant residency on PostgreSQL', () => {
  it.skipIf(!profile?.provisioningUrl)(
    'verifies a failed copy, then moves billing, memberships, sessions and templates in both directions',
    async () => {
      const gym = await createGym();
      const other = await createGym();
      const vendor = await vendorToken();
      const owner = as(gym, gym.ownerToken);
      const member = await createMember(gym);
      const coachingDate = todayInTenant('Asia/Kolkata');
      const coachingPath = '/admin/coaching/diet/members/' + member.id;
      const mealPlan = await owner
        .post(coachingPath, {
          kind: 'DIET',
          name: 'Residency meals',
          startsOn: coachingDate,
          endsOn: coachingDate,
          meals: [{ name: 'Breakfast', foods: 'Dal and roti', kcal: 400, proteinG: 20 }],
        })
        .expect(201);
      const template = (await owner.post(coachingPath + '/' + mealPlan.body.data.id + '/template').expect(201)).body
        .data;
      await as(gym, await memberToken(gym, member.phone))
        .put('/me/coaching/diet/journal', {
          kind: 'WATER',
          date: coachingDate,
          ml: 600,
        })
        .expect(200);
      const otherMember = await createMember(other);
      const plan = await firstPlan(gym);
      const sale = await owner
        .post(`/admin/members/${member.id}/memberships`, {
          planId: plan.id,
          payment: { amountPaise: 10_000, method: 'UPI' },
        })
        .expect(201);
      const invoiceId = sale.body.data.invoice.id;
      const branchId = (await owner.get('/admin/branches').expect(200)).body.data[0].id;
      const expense = await owner
        .post('/admin/expenses', {
          branchId,
          occurredOn: '2025-01-07',
          category: 'SUPPLIES',
          description: 'Shared gym supplies',
          amountPaise: 3250,
        })
        .expect(201);
      const expenseReport = '/admin/expenses?from=2025-01-01&to=2025-01-31';
      const kiosk = await owner.post('/admin/kiosks', { name: 'Residency kiosk', branchId }).expect(201);
      const paired = await api()
        .post('/api/v1/kiosk/pair')
        .set('Host', gym.host)
        .send({ code: kiosk.body.data.pairingCode })
        .expect(200);
      const kioskQr = () =>
        api()
          .get('/api/v1/kiosk/qr')
          .set('Host', gym.host)
          .set('Authorization', `Kiosk ${paired.body.data.kioskToken}`);
      await owner
        .put('/admin/master-lists/MEMBER_SOURCE/values/WALK_IN', { labels: { en: 'Desk entry' }, active: false })
        .expect(200);

      const path = `${base}/tenants/${gym.id}/residency`;
      const attach = (req: ReturnType<ReturnType<typeof api>['get']>, token = vendor) =>
        req.set('Host', vendorHost).set('Authorization', `Bearer ${token}`);
      const payload = {
        confirmHostname: gym.host,
        reason: 'Residency integration verification',
        mode: 'DEDICATED',
        profile: 'residency-test',
      };
      const move = async (body: object) =>
        (
          await attach(api().post(`${path}/move`))
            .send(body)
            .expect(202)
        ).body.data.id as string;
      const status = async (id: string) => (await attach(api().get(`${path}/${id}`)).expect(200)).body.data;
      const get = async () => (await attach(api().get(path)).expect(200)).body.data;
      await api().get(path).set('Host', vendorHost).expect(401);
      await createVendorAdmin({
        email: 'residency-support@test.local',
        name: 'Support',
        password: 'SupportTestPass#7',
        role: 'SUPPORT',
        mfa: false,
      });
      const supportLogin = await api()
        .post(`${base}/auth/sign-in`)
        .set('Host', vendorHost)
        .send({ email: 'residency-support@test.local', password: 'SupportTestPass#7' })
        .expect(200);
      await attach(api().get(path), supportLogin.body.data.accessToken).expect(200);
      await attach(api().post(`${path}/move`), supportLogin.body.data.accessToken)
        .send(payload)
        .expect(403);
      await attach(api().post(`${path}/move`))
        .send({ ...payload, confirmHostname: other.host })
        .expect(400);
      await attach(api().post(`${path}/test-connection`))
        .send({ profile: 'residency-test' })
        .expect(200);

      // Only this separately provisioned, disposable database receives the fault-injection trigger.
      const target = new pg.Client({ connectionString: profile!.provisioningUrl });
      await migrate(profile!.provisioningUrl!, () => undefined);
      await target.connect();
      try {
        await target.query(`CREATE FUNCTION gym.test_copy_corruption() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN NEW.full_name := 'Modified during restore'; RETURN NEW; END $$;
        CREATE TRIGGER test_copy_corruption BEFORE INSERT ON gym.members FOR EACH ROW EXECUTE FUNCTION gym.test_copy_corruption();`);
        try {
          const failing = await move(payload);
          await drainJobs();
          expect(await status(failing)).toMatchObject({ state: 'FAILED', failure: expect.stringContaining('members') });
          expect((await get()).mode).toBe('SHARED');
          const original = await owner.get(`/admin/members/${member.id}`).expect(200);
          expect(original.body.data.fullName).toBe(member.fullName);
        } finally {
          await target.query(
            'DROP TRIGGER test_copy_corruption ON gym.members; DROP FUNCTION gym.test_copy_corruption();',
          );
        }

        const there = await move(payload);
        await attach(api().post(`${path}/move`))
          .send(payload)
          .expect(409);
        await vendorDb().exec(
          "UPDATE platform.tenant_database_moves SET state = 'COPYING' WHERE tenant_id = $1 AND id = $2",
          [gym.id, there],
        );
        await owner.get(`/admin/members/${member.id}`).expect(200);
        await owner.patch(`/admin/members/${member.id}`, { fullName: 'During a frozen move' }).expect(409);
        await drainJobs();
        const moved = await status(there);
        expect(moved.state, moved.failure).toBe('COMPLETE');
        expect(moved.verification.payments.totalsPaise.amount_paise).toBe('10000');
        expect((await get()).mode).toBe('DEDICATED');
        expect((await owner.get(coachingPath + '/journal?date=' + coachingDate).expect(200)).body.data.entries).toEqual(
          [{ kind: 'WATER', date: coachingDate, ml: 600 }],
        );
        expect((await owner.get('/admin/coaching/diet/templates').expect(200)).body.data[0].id).toBe(template.id);
        await owner.get(`/admin/members/${otherMember.id}`).expect(404);
        await as(other, other.ownerToken).get(`/admin/members/${member.id}`).expect(404);
        await owner.get(`/admin/invoices/${invoiceId}`).expect(200);
        expect((await owner.get(expenseReport).expect(200)).body.data).toMatchObject({
          totalPaise: 3250,
          entries: [{ id: expense.body.data.id }],
        });
        await owner.get('/admin/staff').expect(200);
        await kioskQr().expect(200);
        const login = await api()
          .post('/api/v1/admin/auth/sign-in')
          .set('Host', gym.host)
          .send({ email: `owner@${gym.slug}.test`, password: 'StaffTestPass#1' })
          .expect(200);
        await as(gym, login.body.data.accessToken).get('/admin/auth/me').expect(200);
        const newEmail = `on-dedicated@${gym.slug}.test`;
        const invited = await owner
          .post('/admin/staff/invitations', {
            email: newEmail,
            fullName: 'New Front Desk',
            roleKey: 'FRONT_DESK',
            allBranches: true,
          })
          .expect(201);
        const inviteLink = new URL(invited.body.data.devInviteUrl);
        const inviteToken =
          new URLSearchParams(inviteLink.hash.slice(1)).get('token') ?? inviteLink.pathname.split('/').at(-1);
        const accept = {
          token: inviteToken,
          fullName: 'New Front Desk',
          password: 'FrontDeskTest#91',
          acceptTerms: true,
        };
        await api().post('/api/v1/admin/auth/set-password').set('Host', gym.host).send(accept).expect(200);
        const newLogin = await api()
          .post('/api/v1/admin/auth/sign-in')
          .set('Host', gym.host)
          .send({ email: newEmail, password: accept.password })
          .expect(200);
        await as(gym, newLogin.body.data.accessToken).get('/admin/auth/me').expect(200);
        const enrolled = await memberToken(gym, member.phone);
        await as(gym, enrolled).get('/me/home').expect(200);
        await kioskQr().expect(200);
        await owner.patch(`/admin/members/${member.id}`, { fullName: 'Updated in dedicated storage' }).expect(200);

        await attach(api().put(`${base}/master-templates/MEMBER_TAG/values/RESIDENCY_TEST`))
          .send({ labels: { en: 'Residency template test' }, active: true })
          .expect(200);
        const sync = () => attach(api().post(`${base}/tenants/${gym.id}/master-lists/sync`));
        expect((await sync().expect(200)).body.data.added).toBeGreaterThan(0);
        expect((await sync().expect(200)).body.data.added).toBe(0);
        const sources = (await owner.get('/admin/master-lists/MEMBER_SOURCE/values').expect(200)).body.data;
        expect(sources.find((row: { code: string }) => row.code === 'WALK_IN')).toMatchObject({
          active: false,
          labels: { en: 'Desk entry' },
        });

        const repair = await move({ ...payload, repair: true });
        await drainJobs();
        expect((await status(repair)).state).toBe('COMPLETE');
        await relayTenantOutbox(gym.id);
        const back = await move({ confirmHostname: gym.host, reason: 'Return to shared residency', mode: 'SHARED' });
        await drainJobs();
        expect((await status(back)).state).toBe('COMPLETE');
        expect((await get()).mode).toBe('SHARED');
        expect((await owner.get(expenseReport).expect(200)).body.data.totalPaise).toBe(3250);
        expect((await owner.get(`/admin/members/${member.id}`).expect(200)).body.data.fullName).toBe(
          'Updated in dedicated storage',
        );
        await as(gym, enrolled).get('/me/home').expect(200);
        const retained = await target.query<{ full_name: string }>(
          'SELECT full_name FROM gym.members WHERE tenant_id = $1 AND id = $2',
          [gym.id, member.id],
        );
        expect(retained.rows[0]?.full_name).toBe('Updated in dedicated storage');
        const routed = await platformDb().one<{ mode: string }>(
          'SELECT mode FROM platform.tenant_database_configs WHERE tenant_id = $1',
          [gym.id],
        );
        expect(routed.mode).toBe('SHARED');

        const register = `${path}/connections`;
        await attach(api().post(register))
          .send({ label: 'Manually prepared', databaseUrl: profile!.servingUrl })
          .expect(409);
        await target.query('SELECT platform.prepare_dedicated_gym($1)', [gym.id]);
        const saved = await attach(api().post(register))
          .send({ label: 'Manually prepared', databaseUrl: profile!.servingUrl })
          .expect(201);
        const direct = saved.body.data.profile as string;
        expect(saved.body.data).toEqual({ profile: direct, label: 'Manually prepared' });
        expect(JSON.stringify(await get())).not.toContain('postgres');
        await attach(api().post(`${base}/tenants/${other.id}/residency/move`))
          .send({
            ...payload,
            confirmHostname: other.host,
            profile: direct,
          })
          .expect(400);
        const directMove = await move({ ...payload, profile: direct });
        await drainJobs();
        expect((await status(directMove)).state).toBe('COMPLETE');
        expect((await owner.get(expenseReport).expect(200)).body.data.totalPaise).toBe(3250);
        await as(gym, enrolled).get('/me/home').expect(200);
        await owner.patch(`/admin/members/${member.id}`, { fullName: 'Manual connection update' }).expect(200);
        const manualBack = await move({
          confirmHostname: gym.host,
          reason: 'Return from manual connection',
          mode: 'SHARED',
        });
        await drainJobs();
        expect((await status(manualBack)).state).toBe('COMPLETE');
        expect((await owner.get(`/admin/members/${member.id}`).expect(200)).body.data.fullName).toBe(
          'Manual connection update',
        );
      } finally {
        await target.end();
      }
    },
    90_000,
  );
});
