// Keep the health probe available during initial environment provisioning.
let application;
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const routed = req.url.match(/^\/api\/web\/([a-z0-9.-]{1,253})\/((?:g\/[a-z0-9-]+\/)?v1\/.*)$/i);
  if (routed) {
    const host = routed[1].toLowerCase();
    if (req.headers.origin && req.headers.origin !== 'https://' + host) {
      res.writeHead(403);
      return res.end();
    }
    req.headers.host = host;
    req.url = '/api/' + routed[2];
  }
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
  ].every((value) => value && !/REPLACE_ME|\.invalid\b/i.test(value));
  if (!configured) {
    if (path === '/api/v1/public/portal' && env.VENDOR_WEB_URL && env.APP_BASE_DOMAIN) {
      const host = req.headers.host;
      const operator = host === new URL(env.VENDOR_WEB_URL).hostname;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({ data: { operator, gym: null, base: host === env.APP_BASE_DOMAIN, configured: false } }),
      );
    }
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
  // Provisioning can finish before Meta approves the WhatsApp sender.
  const sender = [
    'WHATSAPP_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_APP_SECRET',
    'WHATSAPP_VERIFY_TOKEN',
    'WHATSAPP_GRAPH_VERSION',
    'WHATSAPP_INVOICE_TEMPLATE',
  ];
  if (sender.some((key) => !env[key] || /REPLACE_ME|CHANGE_ME/i.test(env[key]))) {
    for (const key of sender) delete env[key];
  }
  const host = req.headers.host;
  if (!routed && host && [env.VERCEL_PROJECT_PRODUCTION_URL, env.VERCEL_URL].includes(host))
    req.headers.host = 'api.' + env.APP_BASE_DOMAIN;
  application ??= import('../dist/app.js').then(({ createApp }) => createApp());
  return (await application)(req, res);
}
