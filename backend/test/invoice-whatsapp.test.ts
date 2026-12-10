import { createHmac } from 'node:crypto';
import { beforeAll, expect, it, vi } from 'vitest';
import { invoiceWhatsAppService } from '../src/modules/invoice-whatsapp/invoice-whatsapp.service';
import { api, as, createGym, createMember, drainJobs, firstPlan, nextPhone, type TestGym } from './helpers';

let gym: TestGym;
let planId: string;
beforeAll(async () => {
  gym = await createGym({ slug: 'olympiad' });
  planId = (await firstPlan(gym)).id;
});

const sender = '100001';
const metaUrl = `https://graph.facebook.com/v27.0/${sender}/messages`;
const webhook = '/api/v1/webhooks/whatsapp';
const statusPath = (id: string) => '/admin/invoice-whatsapp/invoices/' + id;
const memberPath = (id: string) => '/admin/invoice-whatsapp/members/' + id;

it('creates the invoice immediately, then sends a single opted-in template with the committed balance', async () => {
  const owner = as(gym, gym.ownerToken);
  await owner.get('/admin/auth/me').expect(200);
  const member = await createMember(gym, 'WhatsApp Member');
  await owner.put(memberPath(member.id), { enabled: true }).expect(200);
  let callback = '';
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    expect(url).toBe(metaUrl);
    const body = JSON.parse(String(options?.body));
    expect(body.to).toBe(member.phone.slice(1));
    expect(body.template.name).toBe('gymos_invoice_issued_test');
    expect(body.template.components[0].parameters).toHaveLength(6);
    expect(body.template.components[0].parameters[5].text).not.toBe(body.template.components[0].parameters[4].text);
    callback = body.biz_opaque_callback_data;
    return Response.json({ messages: [{ id: 'wamid.gymos-test-1' }] });
  });
  try {
    const invoice = (
      await owner
        .post('/admin/members/' + member.id + '/memberships', {
          planId,
          payment: { amountPaise: 100, method: 'CASH' },
        })
        .expect(201)
    ).body.data.invoice;
    expect(fetch).not.toHaveBeenCalled();
    expect((await owner.get(statusPath(invoice.id)).expect(200)).body.data.state).toBe('QUEUED');
    await drainJobs();
    await invoiceWhatsAppService.deliver(gym.id, invoice.id, { attempts: 2, maxAttempts: 5 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await owner.get(statusPath(invoice.id)).expect(200)).body.data.state).toBe('ACCEPTED');
    await api()
      .get(webhook)
      .query({
        'hub.mode': 'subscribe',
        'hub.verify_token': 'gymos-test-whatsapp-verify',
        'hub.challenge': '4839',
      })
      .expect(200, '4839');
    const receipt = (status: string, valid = true) => {
      const data = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: sender },
                  statuses: [
                    {
                      id: 'wamid.gymos-test-1',
                      status,
                      recipient_id: member.phone.slice(1),
                      biz_opaque_callback_data: callback,
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const signature = createHmac('sha256', 'gymos-test-whatsapp-secret').update(data).digest('hex');
      return api()
        .post(webhook)
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', valid ? 'sha256=' + signature : 'invalid')
        .send(data);
    };
    await receipt('delivered', false).expect(403);
    await receipt('delivered').expect(200);
    await receipt('sent').expect(200);
    await receipt('delivered').expect(200);
    expect((await owner.get(statusPath(invoice.id)).expect(200)).body.data.state).toBe('DELIVERED');
  } finally {
    fetch.mockRestore();
  }
});

it('checks consent at dispatch and invalidates it after the number changes', async () => {
  const owner = as(gym, gym.ownerToken);
  const member = await createMember(gym);
  await owner.put(memberPath(member.id), { enabled: true }).expect(200);
  const invoice = (await owner.post('/admin/members/' + member.id + '/memberships', { planId }).expect(201)).body.data
    .invoice;
  await owner.patch('/admin/members/' + member.id, { phone: nextPhone() }).expect(200);
  await owner.patch('/admin/members/' + member.id, { phone: member.phone }).expect(200);
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    throw Error('Unexpected send');
  });
  try {
    await drainJobs();
    expect(fetch).not.toHaveBeenCalled();
    expect((await owner.get(statusPath(invoice.id)).expect(200)).body.data).toMatchObject({
      state: 'SKIPPED',
      reason: 'NO_OPT_IN',
    });
  } finally {
    fetch.mockRestore();
  }
});

it('retries an explicit rate limit and avoids a duplicate after an ambiguous response', async () => {
  const owner = as(gym, gym.ownerToken);
  const member = await createMember(gym);
  await owner.put(memberPath(member.id), { enabled: true }).expect(200);
  const invoice = (await owner.post('/admin/members/' + member.id + '/memberships', { planId }).expect(201)).body.data
    .invoice;
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response('{}', { status: 429 }))
    .mockRejectedValueOnce(new Error('provider timeout'));
  try {
    const send = (attempts: number) => invoiceWhatsAppService.deliver(gym.id, invoice.id, { attempts, maxAttempts: 5 });
    await expect(send(1)).rejects.toThrow('rate limited');
    expect((await owner.get(statusPath(invoice.id)).expect(200)).body.data.state).toBe('RETRY');
    await send(2);
    await send(3);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await owner.get(statusPath(invoice.id)).expect(200)).body.data.state).toBe('UNKNOWN');
  } finally {
    fetch.mockRestore();
  }
});
