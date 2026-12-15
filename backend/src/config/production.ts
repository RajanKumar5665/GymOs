interface Settings {
  APP_BASE_DOMAIN: string;
  WEB_URL_TEMPLATE: string;
  VENDOR_WEB_URL: string;
  JWT_ACCESS_SECRET: string;
  QR_SECRET: string;
  ENCRYPTION_KEY: string;
  MESSAGE_RELAY_TOKEN?: string | undefined;
  MESSAGE_RELAY_URL?: string | undefined;
}

export function productionIssues(env: Settings) {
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
    [base, 'api.' + base, 'www.' + base].includes(vendor.hostname) ||
    vendor.hostname === 'localhost' ||
    vendor.hostname.endsWith('.localhost')
  )
    issues.push('VENDOR_WEB_URL needs its own HTTPS hostname');
  if (!env.MESSAGE_RELAY_URL || !env.MESSAGE_RELAY_TOKEN)
    issues.push('Configure the message relay for OTP and email delivery');
  const secrets = [env.JWT_ACCESS_SECRET, env.QR_SECRET, env.ENCRYPTION_KEY, env.MESSAGE_RELAY_TOKEN].filter(
    (s): s is string => !!s,
  );
  if (new Set(secrets).size !== secrets.length || secrets.some((s) => /change_me|replace_me|^(.+)\1+$/i.test(s)))
    issues.push('Use separate random keys and replace example secrets');
  return issues;
}
