import { beforeAll, describe, expect, it } from 'vitest';
import { as, createGym, createMember, firstPlan, staffToken, type TestGym } from './helpers';

let gym: TestGym;
let plan: { id: string; pricePaise: number };

beforeAll(async () => {
  gym = await createGym();
  plan = await firstPlan(gym, 'Quarterly'); // ₹4,000 incl. 18% GST, 15 freeze days, 1 freeze
});

describe('memberships + GST invoices', () => {
  it('assigns a membership with a partial payment → PARTIALLY_PAID, then settles → PAID', async () => {
    const m = await createMember(gym);
    const owner = as(gym, gym.ownerToken);
    const res = await owner.post(`/gym/members/${m.id}/memberships`, {
      planId: plan.id,
      payment: { amountPaise: 100_000, method: 'UPI' },
    });
    expect(res.status).toBe(201);
    const inv = res.body.data.invoice;
    expect(inv.invoiceNumber).toMatch(/^[A-Z0-9]{1,3}\/\d{2}-\d{2}\/\d{6}$/);
    expect(inv.invoiceNumber.length).toBeLessThanOrEqual(16);
    expect(inv.totalPaise).toBe(400_000);
    // 18% inclusive: taxable = round(400000 / 1.18) = 338983, tax = 61017 split CGST/SGST
    expect(inv.cgstPaise + inv.sgstPaise).toBe(61_017);
    expect(inv.subtotalPaise - inv.discountPaise + inv.cgstPaise + inv.sgstPaise).toBe(inv.totalPaise);
    expect(inv.status).toBe('PARTIALLY_PAID');
    expect(inv.balancePaise).toBe(300_000);

    const over = await owner.post(`/gym/invoices/${inv.id}/payments`, { amountPaise: 300_001, method: 'CASH' });
    expect(over.status).toBe(422);
    expect(over.body.error.code).toBe('PAYMENT_EXCEEDS_BALANCE');

    const settle = await owner.post(`/gym/invoices/${inv.id}/payments`, { amountPaise: 300_000, method: 'CASH' });
    expect(settle.status).toBe(200);
    expect(settle.body.data.invoice.status).toBe('PAID');
  });

  it('Idempotency-Key prevents double-charging on retries', async () => {
    const m = await createMember(gym);
    const owner = as(gym, gym.ownerToken);
    const inv = (await owner.post(`/gym/members/${m.id}/memberships`, { planId: plan.id })).body.data.invoice;
    const pay = () =>
      owner
        .post(`/gym/invoices/${inv.id}/payments`, { amountPaise: 50_000, method: 'UPI' })
        .set('Idempotency-Key', `retry-${inv.id}`);
    const first = await pay();
    const second = await pay();
    expect(first.body.data.paymentId).toBe(second.body.data.paymentId);
    expect(second.body.data.duplicate).toBe(true);
    expect(second.body.data.invoice.paidPaise).toBe(50_000);
  });

  it('renewal continues from the current end date and never overlaps', async () => {
    const m = await createMember(gym);
    const owner = as(gym, gym.ownerToken);
    const first = (await owner.post(`/gym/members/${m.id}/memberships`, { planId: plan.id })).body.data.membership;
    const renewal = (await owner.post(`/gym/members/${m.id}/memberships`, { planId: plan.id })).body.data.membership;
    const dayAfter = new Date(Date.parse(first.endDate) + 86_400_000).toISOString().slice(0, 10);
    expect(renewal.startDate).toBe(dayAfter);
    expect(renewal.status).toBe('UPCOMING');
    const clash = await owner.post(`/gym/members/${m.id}/memberships`, { planId: plan.id, startDate: first.startDate });
    expect(clash.status).toBe(409);
  });

  it('invoice numbers stay unique and gap-free under concurrent sales', async () => {
    const owner = as(gym, gym.ownerToken);
    const members = await Promise.all(Array.from({ length: 8 }, () => createMember(gym)));
    const results = await Promise.all(
      members.map((m) => owner.post(`/gym/members/${m.id}/memberships`, { planId: plan.id })),
    );
    const numbers = results.map((r) => {
      expect(r.status).toBe(201);
      return Number(r.body.data.invoice.invoiceNumber.split('/')[2]);
    });
    numbers.sort((x, y) => x - y);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers[numbers.length - 1]! - numbers[0]!).toBe(numbers.length - 1);
  });

  it('freeze extends the end date and enforces plan limits', async () => {
    const m = await createMember(gym);
    const owner = as(gym, gym.ownerToken);
    const ms = (await owner.post(`/gym/members/${m.id}/memberships`, { planId: plan.id })).body.data.membership;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const tooLong = await owner.post(`/gym/memberships/${ms.id}/freeze`, { startDate: tomorrow, days: 16 });
    expect(tooLong.body.error.code).toBe('FREEZE_LIMIT_REACHED');
    const ok = await owner.post(`/gym/memberships/${ms.id}/freeze`, { startDate: tomorrow, days: 10 });
    expect(ok.status).toBe(200);
    expect(Date.parse(ok.body.data.endDate) - Date.parse(ms.endDate)).toBe(10 * 86_400_000);
    const second = await owner.post(`/gym/memberships/${ms.id}/freeze`, { startDate: tomorrow, days: 1 });
    expect(second.body.error.code).toBe('FREEZE_LIMIT_REACHED'); // plan allows 1 freeze
    const unfreeze = await owner.post(`/gym/memberships/${ms.id}/unfreeze`);
    expect(unfreeze.body.data.endDate).toBe(ms.endDate);
  });

  it('front desk cannot refund or give large discounts; owner can', async () => {
    const desk = as(gym, await staffToken(gym, 'FRONT_DESK'));
    const m = await createMember(gym);
    const big = await desk.post(`/gym/members/${m.id}/memberships`, { planId: plan.id, discountPaise: 200_000 });
    expect(big.status).toBe(403);
    expect(big.body.error.code).toBe('PERMISSION_DENIED');
    const sale = await desk.post(`/gym/members/${m.id}/memberships`, {
      planId: plan.id,
      payment: { amountPaise: 400_000, method: 'CASH' },
    });
    expect(sale.status).toBe(201);
    const paymentId = sale.body.data.invoice.payments[0].id;
    expect((await desk.post(`/gym/payments/${paymentId}/refund`, { amountPaise: 1000, reason: 'test' })).status).toBe(
      403,
    );
    const refund = await as(gym, gym.ownerToken).post(`/gym/payments/${paymentId}/refund`, {
      amountPaise: 100_000,
      reason: 'Moved city',
    });
    expect(refund.status).toBe(200);
    expect(refund.body.data.paidPaise).toBe(300_000);
    expect(refund.body.data.status).toBe('PARTIALLY_PAID');
  });

  it('cancelling an unpaid membership voids its invoice so it is not a due', async () => {
    const m = await createMember(gym);
    const owner = as(gym, gym.ownerToken);
    const sale = (await owner.post(`/gym/members/${m.id}/memberships`, { planId: plan.id })).body.data;
    const cancel = await owner.post(`/gym/memberships/${sale.membership.id}/cancel`, { reason: 'Changed mind' });
    expect(cancel.body.data.status).toBe('CANCELLED');
    const inv = await owner.get(`/gym/invoices/${sale.invoice.id}`);
    expect(inv.body.data.status).toBe('VOID');
  });
});
