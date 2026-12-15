import { randomBytes } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { config } from '../src/config';
import { productionIssues } from '../src/config/production';
import { getVendorPool } from '../src/db/pool';
import { api, createGym } from './helpers';

it('checks production origins, secrets and messaging', () => {
  const key = () => randomBytes(32).toString('hex');
  const settings = {
    APP_BASE_DOMAIN: 'fitness.example',
    WEB_URL_TEMPLATE: 'https://{slug}.fitness.example',
    VENDOR_WEB_URL: 'https://vendor.fitness.example/vendor-console',
    JWT_ACCESS_SECRET: key(),
    QR_SECRET: key(),
    ENCRYPTION_KEY: key(),
    WHATSAPP_ACCESS_TOKEN: key(),
    WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  };
  expect(productionIssues(settings)).toEqual([]);
  expect(
    productionIssues({ ...settings, WHATSAPP_PHONE_NUMBER_ID: undefined, WHATSAPP_ACCESS_TOKEN: undefined }),
  ).toEqual([]);
  for (const change of [
    { WEB_URL_TEMPLATE: 'https://{slug}.elsewhere.example' },
    { VENDOR_WEB_URL: 'http://vendor.fitness.example' },
    { QR_SECRET: settings.JWT_ACCESS_SECRET },
    { WHATSAPP_PHONE_NUMBER_ID: undefined },
    { JWT_ACCESS_SECRET: 'CHANGE_ME_at_least_32_chars_long_random_value' },
  ])
    expect(productionIssues({ ...settings, ...change }).length).toBeGreaterThan(0);
});

it('serves known production domains only and exposes only public routing settings', async () => {
  const gym = await createGym();
  const restore = config.isProd;
  try {
    Object.assign(config, { isProd: true });
    for (const host of [
      config.APP_BASE_DOMAIN,
      'api.' + config.APP_BASE_DOMAIN,
      new URL(config.VENDOR_WEB_URL).hostname,
      gym.host,
    ])
      await api()
        .get('/api/v1/public/config')
        .set('Host', host)
        .expect(200, {
          data: { baseDomain: config.APP_BASE_DOMAIN },
        });
    await api().get('/api/v1/platform/tenants').set('Host', gym.host).expect(403);
    await api().get('/api/v1/vendor/tenants').set('Host', config.APP_BASE_DOMAIN).expect(403);
    await api()
      .get('/api/v1/public/portal')
      .set('Host', gym.host)
      .expect(200, {
        data: { operator: false, gym: gym.slug, base: false, configured: true },
      });
    await api()
      .get('/admin')
      .set('Host', 'missing.' + config.APP_BASE_DOMAIN)
      .expect(404);
    await api().get('/api/v1/health').set('Host', 'unverified.example').expect(404);
  } finally {
    Object.assign(config, { isProd: restore });
  }
});

it('reports database outages without disclosing details', async () => {
  await api()
    .get('/api/v1/ready')
    .expect(200, { data: { ok: true } });
  const probe = vi.spyOn(getVendorPool(), 'query').mockImplementationOnce(() => {
    throw new Error('private');
  });
  try {
    await api()
      .get('/api/v1/ready')
      .set('Host', 'api.localhost')
      .expect(503, { data: { ok: false } });
    await api().get('/api/v1/health').expect(200);
  } finally {
    probe.mockRestore();
  }
});
