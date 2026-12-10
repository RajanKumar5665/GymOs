import type { Claims } from '../lib/jwt';
import type { TenantInfo } from '../modules/platform/tenant-lookup.repo';
import type { TenantUser } from '../middleware/auth';
import type { VendorAdmin } from '../middleware/auth';

declare global {
  namespace Express {
    interface Request {
      rawWebhookBody?: Buffer;
      valid?: { query?: unknown; params?: unknown };
      /** Tenant resolved from the Host header (gym web). */
      hostTenant?: TenantInfo | null;
      /** True when the Host is the vendor console. */
      isVendorHost?: boolean;
      auth?: Claims;
      tenant?: TenantInfo;
      user?: TenantUser;
      vendor?: VendorAdmin;
      kiosk?: { id: string; tenantId: string; branchId: string };
    }
  }
}

export {};
