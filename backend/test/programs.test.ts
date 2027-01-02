import { beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/db/sql';
import { addDays, todayInTenant } from '../src/lib/dates';
import { publicName } from '../src/modules/challenges/challenges.service';
import { as, createGym, createMember, firstPlan, memberToken, staffToken, type TestGym } from './helpers';

let gym: TestGym;
let other: TestGym;
let plan: { id: string; pricePaise: number };
const today = todayInTenant('Asia/Kolkata');
const MINUTE = 60_000;
const from = (minutes: number) => new Date(Date.now() + minutes * MINUTE).toISOString();

beforeAll(async () => {
  [gym, other] = await Promise.all([createGym(), createGym()]);
  plan = await firstPlan(gym);
});

const owner = () => as(gym, gym.ownerToken);

describe('class attendance', () => {
  it('marks confirmed bookings only, once the class is about to start', async () => {
    const branchId = (await owner().get('/admin/branches').expect(200)).body.data[0].id;
    const person = await createMember(gym, 'Class Goer');
    const member = as(gym, await memberToken(gym, person.phone));
    const schedule = async (starts: number) =>
      (
        await owner()
          .post('/admin/classes', {
            branchId,
            name: 'Mobility',
            startsAt: from(starts),
            endsAt: from(starts + 60),
            capacity: 5,
          })
          .expect(201)
      ).body.data.id as string;
    const later = await schedule(180);
    const soon = await schedule(10);
    await member.post(`/me/classes/${later}/book`).expect(200);
    const mark = { memberId: person.id, attendance: 'ATTENDED' };
    await owner().put(`/admin/classes/${later}/attendance`, mark).expect(409);
    await owner().put(`/admin/classes/${soon}/attendance`, mark).expect(404); // no booking
    await member.post(`/me/classes/${soon}/book`).expect(200);
    await owner().put(`/admin/classes/${soon}/attendance`, mark).expect(200);
    await member.delete(`/me/classes/${soon}/book`).expect(409);
    await as(other, other.ownerToken).put(`/admin/classes/${soon}/attendance`, mark).expect(404);
    const roster = await owner().get(`/admin/classes/${soon}/roster`).expect(200);
    expect(roster.body.data[0].attendance).toBe('ATTENDED');

    await withTenant(gym.id, (db) =>
      db.exec(
        `UPDATE gym.class_sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour'
         WHERE tenant_id = $1 AND id = $2`,
        [gym.id, soon],
      ),
    );
    const past = (await owner().get('/admin/classes?view=past').expect(200)).body.data;
    expect(past).toEqual([expect.objectContaining({ id: soon, attendedCount: 1 })]);
    expect((await owner().get('/admin/classes').expect(200)).body.data.map((c: { id: string }) => c.id)).toEqual([
      later,
    ]);
  });
});

describe('referral rewards', () => {
  it('extends the referrer once, after the referred member has paid', async () => {
    const referrer = await createMember(gym, 'Referrer');
    const stranger = await createMember(other, 'Stranger');
    await owner()
      .post('/admin/members', { fullName: 'Bad Referral', phone: '+919812300001', referredByMemberId: stranger.id })
      .expect(404);
    const referred = (
      await owner()
        .post('/admin/members', { fullName: 'New Friend', phone: '+919812300002', referredByMemberId: referrer.id })
        .expect(201)
    ).body.data;
    const state = async () => (await owner().get('/admin/referrals').expect(200)).body.data.referrals[0].state;
    const reward = () => owner().post(`/admin/referrals/${referred.id}/reward`);
    expect(await state()).toBe('WAITING_PAYMENT');
    await reward().expect(409);
    const sale = (
      await owner().post(`/admin/members/${referred.id}/memberships`, {
        planId: plan.id,
        payment: { amountPaise: plan.pricePaise, method: 'CASH' },
      })
    ).body.data;
    expect(sale.invoice.status).toBe('PAID');
    expect(await state()).toBe('REFERRER_INACTIVE');
    const own = (await owner().post(`/admin/members/${referrer.id}/memberships`, { planId: plan.id })).body.data
      .membership;
    expect(await state()).toBe('READY');
    await reward().expect(409); // bonus days not set
    await owner().put('/admin/referrals/settings', { bonusDays: 7 }).expect(200);
    const results = await Promise.all([reward(), reward()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const after = (await owner().get(`/admin/members/${referrer.id}/memberships`).expect(200)).body.data;
    expect(after[0].endDate).toBe(addDays(own.endDate, 7));
    expect(await state()).toBe('AWARDED');
    await as(gym, await staffToken(gym, 'FRONT_DESK'))
      .get('/admin/referrals')
      .expect(403);
  });
});

describe('personal training bookings', () => {
  it('prevents clashes and overbooking, and fixes commission when a session is completed', async () => {
    const trainer = as(gym, await staffToken(gym, 'TRAINER'));
    const person = await createMember(gym, 'PT Client');
    const packPath = `/admin/coaching/training/members/${person.id}`;
    const pack = (
      await owner()
        .post(packPath, {
          kind: 'TRAINING',
          name: 'Two sessions',
          trainer: 'Coach',
          totalSessions: 2,
          instructions: '',
          startsOn: addDays(today, -5),
          endsOn: addDays(today, 30),
        })
        .expect(201)
    ).body.data;
    const diaryPath = `/admin/training?from=${addDays(today, -5)}&to=${addDays(today, 10)}`;
    const trainerId = (await owner().get(diaryPath).expect(200)).body.data.trainers[0].trainerId;
    await trainer.put(`/admin/training/trainers/${trainerId}/rate`, { sessionPaise: 999_999 }).expect(403);
    await owner().put(`/admin/training/trainers/${trainerId}/rate`, { sessionPaise: 30_000 }).expect(200);

    const slot = { memberId: person.id, planId: pack.id, trainerId, startsAt: from(1440), minutes: 60 };
    await owner()
      .post('/admin/training', { ...slot, startsAt: from(-60) })
      .expect(400);
    const same = await Promise.all([owner().post('/admin/training', slot), owner().post('/admin/training', slot)]);
    expect(same.map((r) => r.status).sort()).toEqual([201, 409]);
    const first = same.find((r) => r.status === 201)!.body.data.id;
    await trainer.post('/admin/training', { ...slot, startsAt: from(1500) }).expect(201); // back to back
    await owner()
      .post('/admin/training', { ...slot, startsAt: from(2880) })
      .expect(409); // pack is full
    await as(other, other.ownerToken).post(`/admin/training/${first}/close`, { status: 'CANCELLED' }).expect(404);
    await owner().post(`/admin/training/${first}/close`, { status: 'COMPLETED' }).expect(409); // not started

    const member = as(gym, await memberToken(gym, person.phone));
    const mine = (await member.get('/me/training').expect(200)).body.data;
    expect(mine).toHaveLength(2);
    expect(mine[0]).not.toHaveProperty('commissionPaise');

    await withTenant(gym.id, (db) =>
      db.exec(
        `UPDATE gym.training_bookings SET starts_at = starts_at - interval '2 days', ends_at = ends_at - interval '2 days'
         WHERE tenant_id = $1 AND id = $2`,
        [gym.id, first],
      ),
    );
    const done = await trainer.post(`/admin/training/${first}/close`, { status: 'COMPLETED' }).expect(200);
    expect(done.body.data.commissionPaise).toBe(30_000);
    await owner().post(`/admin/training/${first}/close`, { status: 'CANCELLED' }).expect(409);
    await owner().put(`/admin/training/trainers/${trainerId}/rate`, { sessionPaise: 50_000 }).expect(200);
    expect((await owner().get(diaryPath).expect(200)).body.data.trainers[0]).toMatchObject({
      sessionPaise: 50_000,
      completed: 1,
      earnedPaise: 30_000,
    });
    expect((await owner().get(packPath).expect(200)).body.data[0].usedSessions).toBe(1);

    const second = as(gym, await staffToken(gym, 'TRAINER'));
    expect((await second.get(diaryPath).expect(200)).body.data.bookings).toEqual([]);
  });
});

describe('challenges', () => {
  it('ranks members by days visited and hides full names from other members', async () => {
    const [a, b] = [await createMember(gym, 'Asha Sharma'), await createMember(gym, 'Ravi Verma')];
    await withTenant(gym.id, async (db) => {
      for (const [memberId, hours] of [
        [a.id, [0, 0.01, 24]],
        [b.id, [0]],
      ] as const)
        for (const h of hours)
          await db.exec(
            `INSERT INTO gym.attendance (tenant_id, branch_id, member_id, method, outcome, checked_in_at)
             SELECT tenant_id, home_branch_id, id, 'MANUAL', 'ALLOWED', now() - make_interval(secs => $3)
             FROM gym.members WHERE tenant_id = $1 AND id = $2`,
            [gym.id, memberId, h * 3600],
          );
    });
    const input = { name: 'January streak', startsOn: addDays(today, -3), endsOn: addDays(today, 3), targetVisits: 5 };
    await owner()
      .post('/admin/challenges', { ...input, targetVisits: 8 })
      .expect(400);
    const { id } = (await owner().post('/admin/challenges', input).expect(201)).body.data;
    const board = (await owner().get(`/admin/challenges/${id}/leaderboard`).expect(200)).body.data;
    expect(board.map((r: { name: string; visits: number; rank: number }) => [r.name, r.visits, r.rank])).toEqual([
      ['Asha Sharma', 2, 1],
      ['Ravi Verma', 1, 2],
    ]);
    await as(other, other.ownerToken).get(`/admin/challenges/${id}/leaderboard`).expect(404);
    const member = as(gym, await memberToken(gym, b.phone));
    const mine = (await member.get('/me/challenges').expect(200)).body.data;
    expect(mine[0]).toMatchObject({ myVisits: 1, myRank: 2 });
    expect(mine[0].leaders[0]).toEqual({ name: 'Asha S.', visits: 2, rank: 1, me: false });
    expect(JSON.stringify(mine)).not.toContain('Sharma');
    expect(publicName('Asha')).toBe('Asha');
    await owner().post(`/admin/challenges/${id}/archive`).expect(200);
    expect((await member.get('/me/challenges').expect(200)).body.data).toEqual([]);
  });
});

describe('migration import', () => {
  it('brings running memberships and unpaid balances, and saves nothing when one row is wrong', async () => {
    const post = (members: object[]) => owner().post('/admin/members/import', { members });
    const good = {
      fullName: 'Old Member',
      phone: '+919812300011',
      plan: 'monthly',
      planEndsOn: addDays(today, 12),
      duePaise: 50_000,
    };
    const expired = {
      fullName: 'Lapsed Member',
      phone: '+919812300012',
      plan: 'Monthly',
      planEndsOn: addDays(today, -4),
    };
    const unknown = { fullName: 'Wrong Plan', phone: '+919812300013', plan: 'Platinum', planEndsOn: today };
    await post([{ ...good, planEndsOn: undefined }]).expect(400);
    const failed = await post([good, unknown]).expect(400);
    expect(failed.body.error.message).toContain('Member 2');
    const find = async (name: string) =>
      (
        await owner()
          .get('/admin/members?q=' + encodeURIComponent(name))
          .expect(200)
      ).body.data;
    expect(await find('Old Member')).toEqual([]);
    const saved = await post([good, expired]).expect(201);
    expect(saved.body.data).toEqual({ imported: 2, memberships: 2, openingDuePaise: 50_000 });
    expect((await find('Old Member'))[0]).toMatchObject({
      duePaise: 50_000,
      currentMembership: { status: 'ACTIVE', endDate: good.planEndsOn },
    });
    expect((await find('Lapsed Member'))[0].currentMembership.status).toBe('EXPIRED');
  });
});
