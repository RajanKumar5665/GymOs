import { createHmac, randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays, todayInTenant } from '../src/lib/dates';
import {
  api,
  as,
  createGym,
  createMember,
  firstPlan,
  memberToken,
  staffToken,
  vendorToken,
  type TestGym,
} from './helpers';

let gym: TestGym;
let other: TestGym;
let branchId: string;
let first: string;
let second: string;
let desk: string;
let memberId: string;
let secondMemberId: string;

beforeAll(async () => {
  gym = await createGym();
  other = await createGym({ planCode: 'BASIC' });
  branchId = (await as(gym, gym.ownerToken).get('/admin/branches').expect(200)).body.data[0].id;
  const members = await Promise.all([createMember(gym, 'Member A'), createMember(gym, 'Member B')]);
  memberId = members[0].id;
  secondMemberId = members[1].id;
  first = await memberToken(gym, members[0].phone);
  second = await memberToken(gym, members[1].phone);
  desk = await staffToken(gym, 'FRONT_DESK');
});

describe('gym operations', () => {
  it('offers a beginner week with simple meals, light sessions and rest days', async () => {
    const person = await createMember(gym, 'Beginner');
    const member = as(gym, await memberToken(gym, person.phone));
    await member.post('/me/coaching/diet/weekly', { goal: 'BEGINNER' }).expect(201);
    const diet = (await member.get('/me/coaching/diet').expect(200)).body.data[0];
    expect(diet.details.meals).toHaveLength(28);
    expect(diet.details.meals[0].foods).toContain('oats');
    await as(gym, gym.ownerToken)
      .post('/admin/coaching/workouts/members/' + person.id + '/weekly', { goal: 'BEGINNER' })
      .expect(201);
    const workout = (await member.get('/me/coaching/workouts').expect(200)).body.data[0];
    expect(workout.details.exercises[1]).toMatchObject({ name: 'Chair squat', sets: 1, reps: 5 });
    expect(workout.details.exercises.map((exercise: { day: number }) => exercise.day)).not.toContain(7);
  });

  it('starts seven-day plans once and preserves meal indexes when switching days', async () => {
    const person = await createMember(gym, 'Weekly plans');
    const member = as(gym, await memberToken(gym, person.phone));
    const owner = as(gym, gym.ownerToken);
    const date = todayInTenant('Asia/Kolkata');
    const diet = '/me/coaching/diet';
    const weekly = diet + '/weekly';
    const create = () => member.post(weekly, { goal: 'GAIN' }).expect(201);
    const [firstWeek, retry] = await Promise.all([create(), create()]);
    const planId = firstWeek.body.data.id;
    expect(retry.body.data.id).toBe(planId);
    const plans = (await member.get(diet).expect(200)).body.data;
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ personal: true, startsOn: date, endsOn: addDays(date, 6) });
    expect(plans[0].details.meals).toHaveLength(28);
    const meal = { kind: 'MEAL', planId, date, eaten: true };
    await member.put(diet + '/journal', { ...meal, meal: 0 }).expect(200);
    await member.put(diet + '/journal', { ...meal, meal: 27 }).expect(400);
    await member.post(weekly, { goal: 'LOSS' }).expect(409);
    await member.post(diet + '/' + planId + '/archive', {}).expect(200);
    const path = '/admin/coaching/diet/members/' + person.id + '/weekly';
    await as(gym, desk).post(path, { goal: 'LOSS' }).expect(403);
    await owner.post(path, { goal: 'LOSS' }).expect(201);
    const assigned = (await member.get(diet).expect(200)).body.data[0];
    expect(assigned.personal).toBe(false);
    expect(assigned.details.meals[0].kcal).toBeLessThan(plans[0].details.meals[0].kcal);
    await member.post('/me/coaching/workouts/weekly', { goal: 'LOSS' }).expect(201);
    const workout = (await member.get('/me/coaching/workouts').expect(200)).body.data[0];
    expect(workout.details.exercises[0].name).toBe('Standing march');
    const set = { date, planId: workout.id, set: 1, reps: 10, weightKg: 0 };
    await member.put('/me/coaching/workouts/journal', { ...set, exercise: 0 }).expect(200);
    await member.put('/me/coaching/workouts/journal', { ...set, exercise: 4 }).expect(400);
    await member.post('/me/coaching/workouts/' + workout.id + '/archive', {}).expect(200);
    await owner.post('/admin/coaching/workouts/members/' + person.id + '/weekly', { goal: 'GAIN' }).expect(201);
    expect((await member.get('/me/coaching/workouts').expect(200)).body.data[0].details.exercises[0].name).toBe(
      'Chair squat',
    );
  });

  it('enforces class permissions and serializes booking, waitlisting and promotion', async () => {
    const owner = as(gym, gym.ownerToken);
    const a = as(gym, first);
    const b = as(gym, second);
    const input = {
      branchId,
      name: 'Strength circuit',
      startsAt: new Date(Date.now() + 3600_000).toISOString(),
      endsAt: new Date(Date.now() + 7200_000).toISOString(),
      capacity: 1,
    };
    await as(gym, desk).post('/admin/classes', input).expect(403);
    const denied = await as(other, other.ownerToken).get('/admin/classes').expect(403);
    expect(denied.body.error.code).toBe('MODULE_DISABLED');
    const { body } = await owner.post('/admin/classes', input).expect(201);
    const path = '/me/classes/' + body.data.id + '/book';
    const results = await Promise.all([a.post(path).expect(200), b.post(path).expect(200)]);
    expect(results.map((result) => result.body.data.status).sort()).toEqual(['BOOKED', 'WAITLISTED']);
    const booked = results[0].body.data.status === 'BOOKED' ? a : b;
    const queued = booked === a ? b : a;
    await booked.delete(path).expect(200);
    expect((await queued.get('/me/classes').expect(200)).body.data[0].myBooking).toBe('BOOKED');
    const roster = await owner.get('/admin/classes/' + body.data.id + '/roster').expect(200);
    expect(roster.body.data).toEqual([expect.objectContaining({ status: 'BOOKED' })]);
    await owner.post('/admin/classes/' + body.data.id + '/cancel').expect(200);
    await booked.post(path).expect(409);
    expect((await queued.get('/me/classes').expect(200)).body.data[0].cancelledAt).toBeTruthy();
  });

  it('keeps expense totals and voids scoped and excludes voided transactions', async () => {
    const owner = as(gym, gym.ownerToken);
    const input = {
      branchId,
      occurredOn: '2025-01-12',
      category: 'RENT',
      description: 'Hall lease',
      amountPaise: 120_000,
    };
    await as(gym, desk).post('/admin/expenses', input).expect(403);
    const { body } = await owner.post('/admin/expenses', input).expect(201);
    const byDate = '/admin/expenses?from=2025-01-01&to=2025-01-31';
    expect((await owner.get(byDate).expect(200)).body.data.totalPaise).toBe(120_000);
    expect((await as(other, other.ownerToken).get(byDate).expect(200)).body.data.entries).toEqual([]);
    const voidPath = '/admin/expenses/' + body.data.id + '/void';
    await as(other, other.ownerToken).post(voidPath, { reason: 'Wrong bill' }).expect(404);
    await owner.post(voidPath, { reason: 'Duplicate entry' }).expect(200);
    const result = await owner.get(byDate).expect(200);
    expect(result.body.data).toMatchObject({ totalPaise: 0, entries: [{ voidReason: 'Duplicate entry' }] });
  });

  it('collects one editable rating per member and computes NPS', async () => {
    const a = as(gym, first);
    const b = as(gym, second);
    await api().get('/api/v1/me/feedback').expect(401);
    await a.put('/me/feedback', { score: 10, comment: 'Friendly team' }).expect(200);
    await b.put('/me/feedback', { score: 6 }).expect(200);
    await a.put('/me/feedback', { score: 9, comment: 'Good classes' }).expect(200);
    expect((await a.get('/me/feedback').expect(200)).body.data).toMatchObject({ score: 9, comment: 'Good classes' });
    const result = await as(gym, gym.ownerToken).get('/admin/feedback').expect(200);
    expect(result.body.data).toMatchObject({ total: 2, promoters: 1, detractors: 1, nps: 0 });
    await as(gym, desk).get('/admin/feedback').expect(403);
  });

  it('assigns workout and nutrition plans and serializes training session credits', async () => {
    const owner = as(gym, gym.ownerToken);
    const today = todayInTenant('Asia/Kolkata');
    const base = { startsOn: addDays(today, -1), endsOn: addDays(today, 20) };
    const memberPath = (path: string) => '/admin/coaching/' + path + '/members/' + memberId;
    const exercise = await owner
      .post('/admin/coaching/workouts/exercises', { name: 'Goblet squat', muscleGroup: 'Legs' })
      .expect(201);
    await as(gym, desk).post(memberPath('workouts'), {}).expect(403);
    await owner
      .post(memberPath('workouts'), {
        ...base,
        kind: 'WORKOUT',
        name: 'Strength',
        exercises: [{ exerciseId: exercise.body.data.id, day: 1, sets: 3, reps: 12 }],
      })
      .expect(201);
    await owner
      .post(memberPath('diet'), {
        ...base,
        kind: 'DIET',
        name: 'Daily meals',
        meals: [{ name: 'Breakfast', foods: 'Idli and sambar', kcal: 250, proteinG: 10 }],
      })
      .expect(201);
    const pack = await owner
      .post(memberPath('training'), {
        ...base,
        name: 'Starter pack',
        kind: 'TRAINING',
        trainer: 'Coach Meera',
        totalSessions: 1,
      })
      .expect(201);
    const sessionPath = memberPath('training') + '/' + pack.body.data.id + '/sessions';
    const logs = await Promise.all([
      owner.post(sessionPath, { date: today }),
      owner.post(sessionPath, { date: base.startsOn }),
    ]);
    expect(logs.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect((await as(gym, first).get('/me/coaching/workouts').expect(200)).body.data[0].details.exercises[0].name).toBe(
      'Goblet squat',
    );
    expect((await as(gym, first).get('/me/coaching/diet').expect(200)).body.data[0].details.meals[0].foods).toBe(
      'Idli and sambar',
    );
    expect((await as(gym, second).get('/me/coaching/workouts').expect(200)).body.data).toEqual([]);
    expect((await as(gym, first).get('/me/coaching/training').expect(200)).body.data[0].usedSessions).toBe(1);
    await owner.post(memberPath('training') + '/' + pack.body.data.id + '/archive').expect(200);
    expect((await as(gym, first).get('/me/coaching/training').expect(200)).body.data).toEqual([]);
    await as(gym, first).get('/me/activity').expect(200);
  });

  it('reuses coaching templates for multiple members and scopes editable journals to their owners', async () => {
    const owner = as(gym, gym.ownerToken);
    const member = as(gym, first);
    const differentMember = as(gym, second);
    const otherGym = as(other, other.ownerToken);
    const date = todayInTenant('Asia/Kolkata');
    const range = { startsOn: date, endsOn: addDays(date, 10) };
    const workoutPath = '/admin/coaching/workouts/members/' + memberId;
    const dietPath = '/admin/coaching/diet/members/' + memberId;
    const exercise = (
      await owner
        .post('/admin/coaching/workouts/exercises', {
          name: 'Dumbbell press',
          muscleGroup: 'Chest',
          videoUrl: 'https://example.com/press',
        })
        .expect(201)
    ).body.data;
    const workoutInput = {
      ...range,
      kind: 'WORKOUT',
      name: 'Upper body block',
      exercises: [{ exerciseId: exercise.id, day: 1, sets: 2, reps: 8, notes: 'Slow tempo' }],
    };
    const workout = (await owner.post(workoutPath, workoutInput).expect(201)).body.data.id;
    const template = (await owner.post(workoutPath + '/' + workout + '/template').expect(201)).body.data;
    await owner.post(workoutPath + '/' + workout + '/template').expect(409);
    const trainer = as(gym, await staffToken(gym, 'TRAINER'));
    const trainerPath = '/admin/coaching/members/' + memberId + '/trainer';
    const trainerId = (await owner.get(trainerPath).expect(200)).body.data.trainers[0].id;
    await trainer.get(workoutPath).expect(404);
    await trainer.put(trainerPath, { trainerId }).expect(403);
    await owner.put(trainerPath, { trainerId }).expect(200);
    await trainer.get(workoutPath).expect(200);
    expect((await trainer.get('/admin/coaching/members').expect(200)).body.data).toEqual([
      expect.objectContaining({ id: memberId }),
    ]);
    const assignment = '/admin/coaching/workouts/templates/' + template.id + '/assign';
    await owner.post(assignment, { ...range, memberIds: [secondMemberId, randomUUID()] }).expect(404);
    expect((await differentMember.get('/me/coaching/workouts').expect(200)).body.data).toEqual([]);
    await owner.post(assignment, { ...range, memberIds: [memberId, secondMemberId] }).expect(201);
    expect(
      (await owner.post(assignment, { ...range, memberIds: [secondMemberId, memberId] }).expect(201)).body.data,
    ).toEqual({ assigned: 0, alreadyAssigned: 2 });
    expect(
      (await differentMember.get('/me/coaching/workouts').expect(200)).body.data[0].details.exercises[0],
    ).toMatchObject({ videoUrl: 'https://example.com/press', notes: 'Slow tempo' });
    const workoutJournal = '/me/coaching/workouts/journal';
    const set = { date, planId: workout, exercise: 0, set: 1, reps: 8, weightKg: 15.5 };
    await differentMember.put(workoutJournal, set).expect(404);
    await member.put(workoutJournal, { ...set, set: 3 }).expect(400);
    await member.put(workoutJournal, set).expect(200);
    await member.put(workoutJournal, { ...set, reps: 7 }).expect(200);
    expect((await owner.get(workoutPath + '/journal?date=' + date).expect(200)).body.data.entries).toEqual([
      { ...set, reps: 7, exerciseName: 'Dumbbell press' },
    ]);
    expect((await differentMember.get(workoutJournal).expect(200)).body.data.entries).toEqual([]);
    await member.post('/me/coaching/workouts/' + workout + '/archive').expect(404);
    await owner
      .put(workoutPath + '/' + workout, {
        ...workoutInput,
        exercises: [{ ...workoutInput.exercises[0], exerciseId: randomUUID() }],
      })
      .expect(404);
    const revised = await owner
      .put(workoutPath + '/' + workout, { ...workoutInput, name: 'Upper body revision' })
      .expect(201);
    const updatedPlans = (await member.get('/me/coaching/workouts').expect(200)).body.data;
    expect(updatedPlans).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: revised.body.data.id, name: 'Upper body revision' })]),
    );
    expect(updatedPlans.some((row: { id: string }) => row.id === workout)).toBe(false);
    expect((await member.get(workoutJournal).expect(200)).body.data.entries[0]).toMatchObject({
      planId: workout,
      reps: 7,
    });
    const personal = (await member.post('/me/coaching/workouts', { ...workoutInput, name: 'My workout' }).expect(201))
      .body.data.id;
    expect(
      (await member.get('/me/coaching/workouts').expect(200)).body.data.find(
        (row: { id: string }) => row.id === personal,
      ),
    ).toMatchObject({ personal: true });
    await member.post('/me/coaching/workouts/' + personal + '/archive').expect(200);

    const diet = (
      await owner
        .post(dietPath, {
          ...range,
          kind: 'DIET',
          name: 'Training day meals',
          meals: [{ name: 'Lunch', foods: 'Curd and dal', kcal: 395, proteinG: 21.5, carbsG: 55, fatG: 9 }],
        })
        .expect(201)
    ).body.data.id;
    const list = await member.get('/me/coaching/diet/foods').expect(200);
    expect(list.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Plain idli' })]));
    const food = (
      await owner
        .post('/admin/coaching/diet/foods', {
          name: 'Gym lentil bowl',
          serving: '1 bowl',
          kcal: 250,
          proteinG: 16,
          carbsG: 40,
          fatG: 3,
        })
        .expect(201)
    ).body.data;
    await otherGym.get('/admin/coaching/diet/foods').expect(403);
    const dietJournal = '/me/coaching/diet/journal';
    await member.put(dietJournal, { kind: 'WATER', date: addDays(date, 1), ml: 750 }).expect(400);
    await member.put(dietJournal, { kind: 'WATER', date, ml: 750 }).expect(200);
    await member.put(dietJournal, { kind: 'MEAL', date, planId: diet, meal: 0, eaten: true }).expect(200);
    await member.put(dietJournal, { kind: 'FOOD', date, foodId: food.id, servings: 1.5 }).expect(200);
    const entries = (await member.get(dietJournal + '?date=' + date).expect(200)).body.data.entries;
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'WATER', ml: 750 }),
        expect.objectContaining({ kind: 'MEAL', eaten: true }),
        expect.objectContaining({ kind: 'FOOD', food, servings: 1.5 }),
      ]),
    );
    expect((await differentMember.get(dietJournal).expect(200)).body.data.entries).toEqual([]);
  });

  it('records paid POS invoices and decrements stock only once for repeated checkout', async () => {
    const owner = as(gym, gym.ownerToken);
    const product = await owner
      .post('/admin/inventory/products', { sku: 'BOTTLE', name: 'Bottle', pricePaise: 11_800, gstRateBp: 1800 })
      .expect(201);
    const productId = product.body.data.id;
    await owner
      .post('/admin/inventory/adjustments', { branchId, productId, delta: 2, reason: 'New stock' })
      .expect(201);
    const sale = {
      requestId: randomUUID(),
      branchId,
      method: 'CASH',
      items: [{ productId, quantity: 1, expectedPricePaise: 11_800 }],
    };
    await as(gym, desk)
      .get('/admin/inventory/products?branchId=' + branchId)
      .expect(403);
    const cashier = as(gym, desk);
    const responses = await Promise.all([
      cashier.post('/admin/pos/checkout', sale).expect(201),
      cashier.post('/admin/pos/checkout', sale).expect(201),
    ]);
    expect(responses[0].body.data).toMatchObject({ totalPaise: 11_800, paidPaise: 11_800, status: 'PAID' });
    expect(responses[0].body.data.id).toBe(responses[1].body.data.id);
    await cashier
      .post('/admin/pos/checkout', { ...sale, requestId: randomUUID(), items: [{ ...sale.items[0], quantity: 2 }] })
      .expect(409);
    await owner
      .put('/admin/inventory/products/' + productId, {
        sku: 'BOTTLE',
        name: 'Bottle',
        pricePaise: 12_000,
        gstRateBp: 1800,
      })
      .expect(200);
    await cashier.post('/admin/pos/checkout', { ...sale, requestId: randomUUID() }).expect(409);
    expect((await owner.get('/admin/inventory/products?branchId=' + branchId).expect(200)).body.data[0].quantity).toBe(
      1,
    );
    const day = todayInTenant('Asia/Kolkata');
    const gst = await owner.get('/admin/insights/gst?from=' + day + '&to=' + day).expect(200);
    expect(gst.body.data.invoices).toContainEqual(
      expect.objectContaining({ id: responses[0].body.data.id, taxablePaise: 10_000 }),
    );
    await owner.get('/admin/insights/retention?days=14').expect(200);
  });

  it('sends a campaign only to opted-in members and makes publishing idempotent', async () => {
    const owner = as(gym, gym.ownerToken);
    const a = as(gym, first);
    const b = as(gym, second);
    const draft = await owner
      .post('/admin/campaigns', { title: 'Holiday hours', body: 'Gym opens at 7 am.', segment: 'ACTIVE' })
      .expect(201);
    const path = '/admin/campaigns/' + draft.body.data.id + '/send';
    await owner.post(path).expect(409);
    await a.put('/me/campaigns/preference', { optedIn: true }).expect(200);
    expect((await owner.post(path).expect(200)).body.data.recipientCount).toBe(1);
    await owner.post(path).expect(200);
    expect((await a.get('/me/campaigns').expect(200)).body.data.messages).toHaveLength(1);
    expect((await b.get('/me/campaigns').expect(200)).body.data.messages).toEqual([]);
    await a.put('/me/campaigns/preference', { optedIn: false }).expect(200);
    expect((await a.get('/me/campaigns').expect(200)).body.data.optedIn).toBe(false);
  });

  it('applies a coupon to the actual invoice and enforces the usage limit', async () => {
    const owner = as(gym, gym.ownerToken);
    const plan = await firstPlan(gym);
    const today = todayInTenant('Asia/Kolkata');
    const start = addDays(today, 2);
    const coupon = await owner
      .post('/admin/coupons', { code: 'JOIN10', rateBp: 1000, endsOn: addDays(today, 10), maxRedemptions: 1 })
      .expect(201);
    const member = '/admin/members/' + memberId;
    const quote = await owner.get(member + '/coupon-quote?planId=' + plan.id + '&code=join10').expect(200);
    const sale = await owner
      .post(member + '/memberships', { planId: plan.id, startDate: start, couponCode: 'JOIN10' })
      .expect(201);
    expect(sale.body.data.invoice.totalPaise).toBe(quote.body.data.totalPaise);
    const otherMember = await createMember(gym);
    await owner
      .post('/admin/members/' + otherMember.id + '/memberships', { planId: plan.id, couponCode: 'JOIN10' })
      .expect(409);
    expect((await owner.get('/admin/coupons').expect(200)).body.data).toContainEqual(
      expect.objectContaining({ id: coupon.body.data.id, redeemed: 1 }),
    );
  });

  it('settles a hosted invoice exactly once after a signed Razorpay event', async () => {
    const owner = as(gym, gym.ownerToken);
    const vendor = await vendorToken();
    const platform = '/api/v1/platform/tenants/' + gym.id;
    const admin = (path: string) =>
      api()
        .post(platform + path)
        .set('Host', 'vendor.localhost')
        .set('Authorization', 'Bearer ' + vendor);
    const webhookSecret = 'integration-test-webhook-secret';
    await api()
      .put(platform + '/payments')
      .set('Host', 'vendor.localhost')
      .set('Authorization', 'Bearer ' + vendor)
      .send({ enabled: true, credentials: { keyId: 'rzp_test_gymos123', keySecret: 'test-secret', webhookSecret } })
      .expect(200);
    const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (String(input).endsWith('/payments?count=1')) return new Response('{}');
      expect(String(input)).toBe('https://api.razorpay.com/v1/payment_links');
      const sent = JSON.parse(String(options?.body));
      return Response.json({
        id: 'plink_GymOS1',
        short_url: 'https://rzp.io/rzp/gymos',
        status: 'created',
        amount: sent.amount,
        currency: 'INR',
        reference_id: sent.reference_id,
      });
    });
    try {
      await admin('/integration/test').send({ provider: 'RAZORPAY' }).expect(200);
      const linked = await createMember(gym, 'Online payment member');
      const payer = as(gym, await memberToken(gym, linked.phone));
      const plan = await firstPlan(gym);
      const sale = await owner.post('/admin/members/' + linked.id + '/memberships', { planId: plan.id }).expect(201);
      const id = sale.body.data.invoice.id;
      await as(gym, second)
        .post('/me/invoices/' + id + '/checkout')
        .expect(404);
      const path = '/me/invoices/' + id + '/checkout';
      const link = await payer.post(path).expect(200);
      expect(link.body.data.url).toBe('https://rzp.io/rzp/gymos');
      await payer.post(path).expect(200);
      expect(mock).toHaveBeenCalledTimes(2);
      await owner.post('/admin/invoices/' + id + '/payments', { amountPaise: 100, method: 'CASH' }).expect(409);
      const request = JSON.parse(String(mock.mock.calls[1]?.[1]?.body));
      const amount = request.amount;
      const event = JSON.stringify({
        event: 'payment_link.paid',
        payload: {
          payment_link: {
            entity: {
              id: 'plink_GymOS1',
              reference_id: request.reference_id,
              amount,
              amount_paid: amount,
              currency: 'INR',
              status: 'paid',
            },
          },
          payment: {
            entity: {
              id: 'pay_GymOS1',
              amount,
              currency: 'INR',
              status: 'captured',
              captured: true,
              amount_refunded: 0,
            },
          },
        },
      });
      const webhook = '/api/v1/webhooks/razorpay/' + gym.id;
      const signed = createHmac('sha256', webhookSecret).update(event).digest('hex');
      const send = (signature: string) =>
        api().post(webhook).set('Content-Type', 'application/json').set('X-Razorpay-Signature', signature).send(event);
      await send('invalid').expect(403);
      await send(signed).expect(204);
      await send(signed).expect(204);
      const invoice = await owner.get('/admin/invoices/' + id).expect(200);
      expect(invoice.body.data).toMatchObject({ status: 'PAID', paidPaise: amount });
      expect(invoice.body.data.payments).toHaveLength(1);
    } finally {
      mock.mockRestore();
    }
  });
});
