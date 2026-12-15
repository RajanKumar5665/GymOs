// Keep the health probe available during initial environment provisioning.
let application;
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const path = req.url.split('?')[0];
  const env = process.env;
  const configured = [
    env.APP_BASE_DOMAIN,
    env.WEB_URL_TEMPLATE,
    env.VENDOR_WEB_URL,
    env.DATABASE_URL,
    env.VENDOR_DATABASE_URL || env.DATABASE_VENDOR_PASSWORD,
    env.JWT_ACCESS_SECRET,
    env.QR_SECRET,
    env.ENCRYPTION_KEY,
    env.WHATSAPP_ACCESS_TOKEN,
    env.WHATSAPP_PHONE_NUMBER_ID,
    env.WHATSAPP_APP_SECRET,
    env.WHATSAPP_VERIFY_TOKEN,
    env.WHATSAPP_GRAPH_VERSION,
    env.WHATSAPP_INVOICE_TEMPLATE,
  ].every((value) => value && !/REPLACE_ME|\.invalid\b/i.test(value));
  if (!configured) {
    const alive = path === '/api/v1/health' || path === '/';
    res.writeHead(alive ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify(
        alive
          ? { data: { ok: true, configured: false, messaging: 'whatsapp' } }
          : { error: { code: 'SERVICE_UNAVAILABLE', message: 'GymOS setup is pending.' } },
      ),
    );
    return;
  }
  env.NODE_ENV = 'production';
  const host = req.headers.host;
  if (host && [env.VERCEL_PROJECT_PRODUCTION_URL, env.VERCEL_URL].includes(host))
    req.headers.host = 'api.' + env.APP_BASE_DOMAIN;
  application ??= import('../dist/app.js').then(({ createApp }) => createApp());
  return (await application)(req, res);
}
