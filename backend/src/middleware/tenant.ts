/**
 * Resolve the original Host against the verified primary domain registry.
 */
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { tenantLookup } from '../modules/platform/tenant-lookup.repo';

export async function resolveTenantFromHost(req: Request, res: Response, next: NextFunction) {
  const raw = req.headers.host ?? '';
  const host = raw.trim().toLowerCase().replace(/:\d+$/, '');
  const base = config.APP_BASE_DOMAIN.toLowerCase();

  req.hostTenant = null;
  req.isVendorHost = false;
  if (host === new URL(config.VENDOR_WEB_URL).hostname.toLowerCase()) req.isVendorHost = true;
  else if (
    host !== base &&
    !config.reservedSlugs.has(host.replace(`.${base}`, '')) &&
    /^[a-z0-9](?:[a-z0-9.-]{1,251}[a-z0-9])?$/.test(host)
  ) {
    req.hostTenant = await tenantLookup.byHost(host);
  }
  if (config.isProd && !req.hostTenant && !req.isVendorHost && ![base, 'api.' + base, 'www.' + base].includes(host)) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown domain' } });
    return;
  }
  next();
}
