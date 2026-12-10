/**
 * Job name → handler. Handlers must be idempotent (they can run more than once).
 * Payloads carry ids only; handlers re-read data.
 */
import type { JobRow } from './queue.repo';
import { withTenant } from '../db/sql';
import { locationAttendanceRepo } from '../modules/attendance/location-attendance.repo';
import { automationsService } from '../modules/automations/automations.service';
import { membershipsService } from '../modules/memberships/memberships.service';
import { invoiceWhatsAppService } from '../modules/invoice-whatsapp/invoice-whatsapp.service';
import { runResidencyMove } from '../modules/residency/residency.service';
import { provisionTenant } from '../modules/vendor/provisioning.service';

type Handler = (payload: Record<string, unknown>, job: JobRow) => Promise<unknown>;

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string') throw new Error(`Job payload missing ${name}`);
  return v;
};

export const handlers: Record<string, Handler> = {
  'attendance.expire-selfies': (p) => {
    const tenant = str(p.tenantId, 'tenantId');
    return withTenant(tenant, (db) => locationAttendanceRepo.removeExpiredProof(db, tenant));
  },
  'tenant.provision': (p) => provisionTenant(str(p.tenantId, 'tenantId')),
  'residency.move': (p) => runResidencyMove(str(p.tenantId, 'tenantId'), str(p.moveId, 'moveId')),
  'memberships.refresh-status': (p) =>
    membershipsService.refreshStatuses(str(p.tenantId, 'tenantId'), str(p.today, 'today')),
  'automations.daily': (p) => automationsService.runDaily(str(p.tenantId, 'tenantId'), str(p.today, 'today')),
  'notify.member-welcome': (p) =>
    automationsService.memberWelcome(str(p.tenantId, 'tenantId'), str(p.memberId, 'memberId')),
  'notify.membership-assigned': (p) =>
    automationsService.membershipAssigned(str(p.tenantId, 'tenantId'), str(p.membershipId, 'membershipId')),
  'notify.payment-received': (p) =>
    automationsService.paymentReceived(str(p.tenantId, 'tenantId'), str(p.paymentId, 'paymentId')),
  'notify.invoice-whatsapp': (p, job) =>
    invoiceWhatsAppService.deliver(str(p.tenantId, 'tenantId'), str(p.invoiceId, 'invoiceId'), job),
};
