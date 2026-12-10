import type { Db } from '../../db/sql';
import { automationsService } from '../automations/automations.service';
import { branchesService } from '../branches/branches.service';
import { masterListsService } from '../master-lists/master-lists.service';
import { plansService } from '../plans/plans.service';
import { settingsRepo } from '../settings/settings.repo';
import { staffService } from '../staff/staff.service';

interface TenantDefaults {
  id: string;
  slug: string;
  name: string;
  city?: string | null;
  stateCode?: string | null;
  gstin?: string | null;
}

export function branchCodeFromSlug(slug: string) {
  return (
    slug
      .replace(/[^a-z]/gi, '')
      .toUpperCase()
      .slice(0, 3) || 'GYM'
  );
}

export async function seedTenantDefaults(db: Db, tenant: TenantDefaults) {
  await settingsRepo.ensure(db, tenant.id);
  await staffService.seedSystemRoles(db, tenant.id);
  if (!(await branchesService.count(db, tenant.id))) {
    await branchesService.insert(db, tenant.id, {
      name: tenant.city ? `${tenant.name} – ${tenant.city}` : tenant.name,
      code: branchCodeFromSlug(tenant.slug),
      stateCode: tenant.stateCode ?? undefined,
      gstin: tenant.gstin ?? undefined,
      address: { city: tenant.city ?? undefined },
    });
  }
  await plansService.seedDefaults(db, tenant.id);
  await automationsService.seedDefaults(db, tenant.id);
  await masterListsService.syncIn(db, tenant.id);
}
