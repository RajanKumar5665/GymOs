import { expect, it } from 'vitest';
import { api, as, createGym, createMember, nextPhone } from './helpers';

const host = 'localhost';
const auth = '/api/v1/me/auth';
const cookieFrom = (headers: Record<string, unknown>) => {
  const cookies = headers['set-cookie'] as string[] | undefined;
  return cookies?.find((cookie) => cookie.startsWith('gymos_mrt=')) ?? '';
};

it('restores a browser member session after enrollment and keeps the refresh token in the cookie', async () => {
  const gym = await createGym();
  const existing = await createMember(gym, 'Browser member');
  const code = (
    await api()
      .post(auth + '/otp/request')
      .set('Host', host)
      .send({ phone: existing.phone })
      .expect(200)
  ).body.data.devCode;
  const login = await api()
    .post(auth + '/otp/verify')
    .set('Host', host)
    .send({ phone: existing.phone, code })
    .expect(200);
  const before = cookieFrom(login.headers);
  expect(before).toMatch(/Path=\/api\/v1\/me\/auth;.*HttpOnly/);
  expect(login.body.data.refreshToken).toBeUndefined();
  const enrollment = await as({ host }, login.body.data.accessToken)
    .post('/me/enroll', { gymCode: gym.gymCode, fullName: 'Browser member' })
    .expect(201);
  const after = cookieFrom(enrollment.headers);
  expect(after).toContain('HttpOnly');
  expect(after).not.toBe(before);
  expect(enrollment.body.data.refreshToken).toBeUndefined();

  const restored = await api()
    .post(auth + '/refresh')
    .set('Host', host)
    .set('Cookie', after.split(';')[0]!)
    .expect(200);
  expect(restored.body.data.refreshToken).toBeUndefined();
  const session = as({ host }, restored.body.data.accessToken);
  expect((await session.get('/me/home').expect(200)).body.data.member.id).toBe(existing.id);
  await session.get('/me/invoices').expect(200);
  const currentCookie = cookieFrom(restored.headers).split(';')[0]!;
  await api()
    .post(auth + '/sign-out')
    .set('Host', host)
    .set('Cookie', currentCookie)
    .expect(200);
  await api()
    .post(auth + '/refresh')
    .set('Host', host)
    .set('Cookie', currentCookie)
    .expect(401);
});

it('returns native enrollment tokens and routes a gym-host link to the central member portal', async () => {
  const gym = await createGym();
  const phone = nextPhone();
  const code = (
    await api()
      .post(auth + '/otp/request')
      .set('Host', host)
      .send({ phone })
      .expect(200)
  ).body.data.devCode;
  const native = await api()
    .post(auth + '/otp/verify')
    .set('Host', host)
    .set('X-Client', 'mobile')
    .send({ phone, code })
    .expect(200);
  const enrolled = await api()
    .post('/api/v1/me/enroll')
    .set('Host', host)
    .set('X-Client', 'mobile')
    .set('Authorization', 'Bearer ' + native.body.data.accessToken)
    .send({ gymCode: gym.gymCode, fullName: 'Native member' })
    .expect(201);
  expect(enrolled.body.data.refreshToken).toEqual(expect.any(String));
  expect(cookieFrom(enrolled.headers)).toBe('');
  const entry = await api()
    .get('/member-app/')
    .set('Host', gym.host + ':5173')
    .expect(302);
  expect(entry.headers.location).toBe('http://localhost:5173/member-app/');
  const invite = await api()
    .get('/member-app/')
    .query({ gym: gym.gymCode })
    .set('Host', gym.host + ':5173')
    .expect(302);
  expect(invite.headers.location).toBe('http://localhost:5173/member-app/?gym=' + gym.gymCode);
});
