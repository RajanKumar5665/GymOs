/**
 * Tenant provisioning job. Every step is idempotent, so a retry after a crash is safe.
 *   1. settings row, system roles + permissions
 *   2. default branch (code from slug), default membership plans, automation rules
 *   3. verify RLS round-trip, flip status to TRIAL/ACTIVE
 *   4. invite the owner (WhatsApp sent after commit)
 */
import { withTenant } from '../../db/sql';
import { logger } from '../../lib/logger';
import { audit, SYSTEM_ACTOR } from '../platform/audit.repo';
import { entitlements } from '../platform/entitlements.repo';
import { tenantLookup } from '../platform/tenant-lookup.repo';
import { settingsRepo } from '../settings/settings.repo';
import { staffService } from '../staff/staff.service';
import { seedTenantDefaults } from './tenant-defaults.service';
import { vendorService } from './vendor.service';

export { branchCodeFromSlug } from './tenant-defaults.service';

export async function provisionTenant(tenantId: string): Promise<void> {
  const tenant = await vendorService.tenantRow(tenantId);
  if (!tenant) throw new Error(`Tenant ${tenantId} not found`);
  if (!['PROVISIONING', 'PROVISIONING_FAILED'].includes(tenant.status)) {
    logger.info({ tenantId }, 'tenant already provisioned – skipping');
    return;
  }
  await vendorService.stepStatus(tenantId, 'provision', 'RUNNING');
  try {
    const invitation = await withTenant(tenantId, async (db) => {
      await seedTenantDefaults(db, tenant);

      // Verify the tenant is readable through RLS before going live.
      const s = await settingsRepo.get(db, tenantId);
      if (!s) throw new Error('RLS verification failed');

      const inv = await staffService.createInvitation(
        db,
        tenantId,
        { email: tenant.ownerEmail, fullName: tenant.ownerName, phone: tenant.ownerPhone, roleKey: 'OWNER' },
        { type: 'SYSTEM', id: null },
      );
      await audit(db, SYSTEM_ACTOR, {
        tenantId,
        action: 'tenant.provisioned',
        entityType: 'tenant',
        entityId: tenantId,
      });
      return inv;
    });

    const sub = await vendorService.liveSubscription(tenantId);
    await vendorService.setStatusRaw(tenantId, sub?.status === 'TRIAL' ? 'TRIAL' : 'ACTIVE', null);
    await vendorService.stepStatus(tenantId, 'provision', 'SUCCEEDED');
    tenantLookup.invalidate({ id: tenantId, slug: tenant.slug });
    entitlements.invalidate(tenantId);

    await staffService.sendInvitation({
      phone: tenant.ownerPhone,
      name: tenant.ownerName,
      roleKey: 'OWNER',
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      token: invitation.token,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ tenantId, err }, 'provisioning failed');
    await vendorService.stepStatus(tenantId, 'provision', 'FAILED', message);
    await vendorService.setStatusRaw(tenantId, 'PROVISIONING_FAILED', message.slice(0, 300));
    tenantLookup.invalidate({ id: tenantId, slug: tenant.slug });
    // Not rethrown: the vendor retries explicitly from the console.
  }
}
