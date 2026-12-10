import { beforeAll, describe, expect, it } from 'vitest';
import { buildKioskQr, buildMemberQr, QR_WINDOW_SECONDS } from '../src/lib/qr';
import { withTenant } from '../src/db/sql';
import { branchesService } from '../src/modules/branches/branches.service';
import { api, as, createGym, firstPlan, memberToken, nextPhone, staffToken, type TestGym } from './helpers';
import { locationAttendanceRepo } from '../src/modules/attendance/location-attendance.repo';

let gym: TestGym;
let branchId: string;
let secret: string;

beforeAll(async () => {
  gym = await createGym();
  const branches = await as(gym, gym.ownerToken).get('/gym/branches');
  branchId = branches.body.data[0].id;
  secret = (await withTenant(gym.id, (db) => branchesService.qrSecret(db, gym.id, branchId)))!;
});

const checkIn = (token: string, qrPayload: string) =>
  api().post('/api/v1/member/attendance/check-in').set('Authorization', `Bearer ${token}`).send({ qrPayload });

describe('QR attendance', () => {
  it('member without a membership is denied, and the attempt is logged', async () => {
    const token = await memberToken(gym, nextPhone(), 'No Plan');
    const res = await checkIn(token, buildKioskQr(secret, gym.id, branchId).payload);
    expect(res.status).toBe(201);
    expect(res.body.data.outcome).toBe('DENIED_NO_MEMBERSHIP');
  });

  it('active member checks in; a second scan within cooldown is not duplicated', async () => {
    const phone = nextPhone();
    const token = await memberToken(gym, phone, 'Active Member');
    const members = await as(gym, gym.ownerToken).get(`/gym/members?q=${phone.slice(-6)}`);
    const plan = await firstPlan(gym);
    await as(gym, gym.ownerToken).post(`/gym/members/${members.body.data[0].id}/memberships`, {
      planId: plan.id,
      payment: { amountPaise: plan.pricePaise, method: 'CASH' },
    });

    const first = await checkIn(token, buildKioskQr(secret, gym.id, branchId).payload);
    expect(first.body.data.outcome).toBe('ALLOWED');
    const second = await checkIn(token, buildKioskQr(secret, gym.id, branchId).payload);
    expect(second.body.data.duplicate).toBe(true);
    expect(second.body.data.attendanceId).toBe(first.body.data.attendanceId);
  });

  it('rejects screenshots older than one window and tampered codes', async () => {
    const token = await memberToken(gym, nextPhone());
    const old = buildKioskQr(secret, gym.id, branchId, Date.now() - 3 * QR_WINDOW_SECONDS * 1000).payload;
    expect((await checkIn(token, old)).body.error.code).toBe('QR_EXPIRED');
    const fresh = buildKioskQr(secret, gym.id, branchId).payload;
    const tampered = fresh.slice(0, -3) + (fresh.endsWith('AAA') ? 'BBB' : 'AAA');
    expect((await checkIn(token, tampered)).body.error.code).toBe('QR_INVALID');
    const otherGym = await createGym();
    expect((await checkIn(token, buildKioskQr(secret, otherGym.id, branchId).payload)).body.error.code).toBe(
      'QR_INVALID',
    );
  });

  it('front desk can scan a member’s personal QR', async () => {
    const m = await as(gym, gym.ownerToken).post('/gym/members', { fullName: 'Desk Scan', phone: nextPhone() });
    const res = await as(gym, gym.ownerToken).post('/gym/attendance/scan-member-qr', {
      qrPayload: buildMemberQr(gym.id, m.body.data.id).payload,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.memberName).toBe('Desk Scan');
  });

  it('kiosk pairing: one-time code → device token → rotating QR', async () => {
    const kiosk = await as(gym, gym.ownerToken).post('/gym/kiosks', { name: 'Entrance', branchId });
    expect(kiosk.status).toBe(201);
    const pair = await api().post('/api/v1/kiosk/pair').send({ code: kiosk.body.data.pairingCode });
    expect(pair.status).toBe(200);
    const again = await api().post('/api/v1/kiosk/pair').send({ code: kiosk.body.data.pairingCode });
    expect(again.status).toBe(400); // single use
    const qr = await api().get('/api/v1/kiosk/qr').set('Authorization', `Kiosk ${pair.body.data.kioskToken}`);
    expect(qr.status).toBe(200);
    expect(qr.body.data.payload).toMatch(/^G1\.K\./);
  });
});

describe('location attendance', () => {
  const photo =
    '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAADAAMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==';
  const geo = { latitude: 12.973, longitude: 77.593, radiusM: 100 };
  const proof = () => ({
    latitude: geo.latitude,
    longitude: geo.longitude,
    accuracyM: 10,
    measuredAt: Date.now(),
    selfie: photo,
  });
  const path = '/me/attendance/location';

  it('validates both punches, keeps selfies private, and preserves visits when evidence expires', async () => {
    const owner = as(gym, gym.ownerToken);
    const desk = as(gym, await staffToken(gym, 'FRONT_DESK'));
    const phone = nextPhone();
    const token = await memberToken(gym, phone, 'Location Member');
    const member = as(gym, token);
    const stranger = as(gym, await memberToken(gym, nextPhone()));
    const location = '/admin/attendance/locations/' + branchId;
    expect((await member.get(path).expect(200)).body.data).toEqual({ branches: [], visit: null });
    await member.post(path + '/check-in', { ...proof(), branchId }).expect(409);
    await desk.put(location, { enabled: true, ...geo }).expect(403);
    await owner.put(location, { enabled: true, ...geo }).expect(200);
    expect((await member.get(path).expect(200)).body.data.branches).toEqual([
      { id: branchId, name: expect.any(String) },
    ]);
    await checkIn(token, buildKioskQr(secret, gym.id, branchId).payload).expect(409);
    await member.post(path + '/check-in', { ...proof(), latitude: geo.latitude + 0.002, branchId }).expect(403);
    await member.post(path + '/check-in', { ...proof(), accuracyM: 500, branchId }).expect(400);
    await member.post(path + '/check-in', { ...proof(), selfie: 'AAAAAAAAAAAA', branchId }).expect(400);
    await member.post(path + '/check-in', { ...proof(), measuredAt: Date.now() - 180000, branchId }).expect(400);
    expect((await member.post(path + '/check-in', { ...proof(), branchId }).expect(201)).body.data).toMatchObject({
      outcome: 'DENIED_NO_MEMBERSHIP',
      visit: null,
    });

    const memberId = (await owner.get('/admin/members?q=' + phone.slice(-6)).expect(200)).body.data[0].id;
    const plan = await firstPlan(gym);
    await owner
      .post('/admin/members/' + memberId + '/memberships', {
        planId: plan.id,
        payment: { amountPaise: plan.pricePaise, method: 'CASH' },
      })
      .expect(201);
    const requests = await Promise.all([
      member.post(path + '/check-in', { ...proof(), branchId }),
      member.post(path + '/check-in', { ...proof(), branchId }),
    ]);
    expect(requests.map((response) => response.status).sort()).toEqual([200, 201]);
    const visit = requests[0].body.data.visit;
    expect(requests[1].body.data.visit.id).toBe(visit.id);
    expect((await member.get(path).expect(200)).body.data.visit).toEqual(visit);
    const evidence = '/admin/attendance/' + visit.id + '/evidence';
    await desk.get(evidence).expect(403);
    await member.get(evidence).expect(403);
    expect((await owner.get(evidence).expect(200)).body.data).toMatchObject({ checkIn: photo, checkOut: null });
    const log = (await owner.get('/admin/attendance?memberId=' + memberId).expect(200)).body.data;
    expect(log[0]).toMatchObject({ id: visit.id, method: 'GPS_SELFIE', checkedOutAt: null });
    expect(JSON.stringify(log)).not.toContain(photo);

    await stranger.post(path + '/check-out', { ...proof(), attendanceId: visit.id }).expect(404);
    await member
      .post(path + '/check-out', { ...proof(), longitude: geo.longitude + 0.002, attendanceId: visit.id })
      .expect(403);
    // A branch configuration change does not move the geofence of a visit already in progress.
    await owner.put(location, { enabled: false }).expect(200);
    const close = await member.post(path + '/check-out', { ...proof(), attendanceId: visit.id }).expect(200);
    expect(close.body.data.duplicate).toBe(false);
    expect(close.body.data.visit.checkedOutAt).toBeTruthy();
    const retry = await member.post(path + '/check-out', { ...proof(), attendanceId: visit.id }).expect(200);
    expect(retry.body.data.duplicate).toBe(true);
    expect((await owner.get(evidence).expect(200)).body.data).toMatchObject({ checkIn: photo, checkOut: photo });
    await withTenant(gym.id, async (db) => {
      await db.exec(
        "UPDATE gym.attendance SET checked_in_at = now() - interval '31 days', checked_out_at = now() - interval '31 days' WHERE tenant_id = $1 AND id = $2",
        [gym.id, visit.id],
      );
      await locationAttendanceRepo.removeExpiredProof(db, gym.id);
      expect(
        await db.one('SELECT checkin_selfie, checkout_selfie FROM gym.attendance WHERE tenant_id = $1 AND id = $2', [
          gym.id,
          visit.id,
        ]),
      ).toEqual({ checkin_selfie: null, checkout_selfie: null });
    });
    expect((await owner.get(evidence).expect(200)).body.data).toMatchObject({ checkIn: null, checkOut: null });
    expect((await member.get(path).expect(200)).body.data.visit).toBeNull();
    await owner.put(location, { enabled: true, ...geo }).expect(200);
    const next = (await member.post(path + '/check-in', { ...proof(), branchId }).expect(201)).body.data.visit;
    await owner.post('/admin/attendance/' + next.id + '/close').expect(200);
    expect((await owner.get('/admin/attendance/' + next.id + '/evidence').expect(200)).body.data).toMatchObject({
      closedByStaff: true,
      checkOut: null,
    });
    await owner.get('/admin/dashboard').expect(200);
  });
});
