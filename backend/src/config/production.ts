interface Settings {
  APP_BASE_DOMAIN: string;
  WEB_URL_TEMPLATE: string;
  VENDOR_WEB_URL: string;
  JWT_ACCESS_SECRET: string;
  QR_SECRET: string;
  ENCRYPTION_KEY: string;
  WHATSAPP_ACCESS_TOKEN?: string | undefined;
  WHATSAPP_PHONE_NUMBER_ID?: string | undefined;
}

export function productionIssues(env: Settings, apiOnly = false) {
  const issues: string[] = [];
  const base = env.APP_BASE_DOMAIN;
  if (
    base.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(base) ||
    base.endsWith('.localhost')
  )
    issues.push('APP_BASE_DOMAIN must be a lowercase DNS name without a scheme or port');
  if (env.WEB_URL_TEMPLATE !== 'https://{slug}.' + base)
    issues.push('WEB_URL_TEMPLATE must use HTTPS and match APP_BASE_DOMAIN');
  const vendor = new URL(env.VENDOR_WEB_URL);
  if (
    vendor.protocol !== 'https:' ||
    vendor.username ||
    vendor.password ||
    ((!apiOnly || !base.endsWith('.vercel.app')) && vendor.hostname === base) ||
    ['api.' + base, 'www.' + base].includes(vendor.hostname) ||
    vendor.hostname === 'localhost' ||
    vendor.hostname.endsWith('.localhost')
  )
    issues.push('VENDOR_WEB_URL needs its own HTTPS hostname');
  if (Boolean(env.WHATSAPP_PHONE_NUMBER_ID) !== Boolean(env.WHATSAPP_ACCESS_TOKEN))
    issues.push('Configure both the WhatsApp sender and its access token');
  const secrets = [env.JWT_ACCESS_SECRET, env.QR_SECRET, env.ENCRYPTION_KEY, env.WHATSAPP_ACCESS_TOKEN].filter(
    (s): s is string => !!s,
  );
  if (new Set(secrets).size !== secrets.length || secrets.some((s) => /change_me|replace_me|^(.+)\1+$/i.test(s)))
    issues.push('Use separate random keys and replace example secrets');
  return issues;
}
