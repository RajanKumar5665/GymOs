/**
 * Retention automations + transactional notifications.
 * Pattern for every message: reserve row (dedupe) → commit → call provider → record result.
 * Running a job twice therefore never sends twice.
 */
import { formatINR } from '@gymos/shared';
import { withTenant, type Db } from '../../db/sql';
import { messaging, type Channel } from '../../integrations/messaging';
import type { TenantCtx } from '../../lib/context';
import { addDays } from '../../lib/dates';
import { notFound } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { billingService } from '../billing/billing.service';
import { membersService } from '../members/members.service';
import { membershipsService } from '../memberships/memberships.service';
import { tenantLookup } from '../platform/tenant-lookup.repo';
import { automationsRepo, type AutomationRule } from './automations.repo';

export const DEFAULT_RULES: Omit<AutomationRule, 'id' | 'isEnabled'>[] = [
  {
    trigger: 'MEMBERSHIP_EXPIRING',
    params: { daysBefore: 7 },
    channel: 'WHATSAPP',
    templateKey: 'membership_expiring',
  },
  { trigger: 'DUE_PENDING', params: { daysAfterDue: 0 }, channel: 'WHATSAPP', templateKey: 'dues_reminder' },
  { trigger: 'BIRTHDAY', params: {}, channel: 'WHATSAPP', templateKey: 'birthday' },
  { trigger: 'ABSENT_DAYS', params: { days: 7 }, channel: 'WHATSAPP', templateKey: 'absent' },
  { trigger: 'WELCOME', params: {}, channel: 'WHATSAPP', templateKey: 'welcome' },
];

interface Outgoing {
  memberId: string | null;
  channel: Channel;
  to: string;
  templateKey: string;
  vars: Record<string, string | number>;
  dedupeKey: string;
}

/** Reserve → send → record. Safe to call repeatedly with the same dedupeKey. */
async function deliver(tenantId: string, msg: Outgoing): Promise<'SENT' | 'SKIPPED' | 'FAILED'> {
  const reserved = await withTenant(tenantId, (db) =>
    automationsRepo.reserveMessage(db, tenantId, {
      memberId: msg.memberId,
      channel: msg.channel,
      templateKey: msg.templateKey,
      recipient: msg.to,
      dedupeKey: msg.dedupeKey,
    }),
  );
  if (!reserved) return 'SKIPPED';
  try {
    const r = await messaging.send({ channel: msg.channel, to: msg.to, templateKey: msg.templateKey, vars: msg.vars });
    await withTenant(tenantId, (db) =>
      automationsRepo.markMessage(db, tenantId, reserved.id, 'SENT', r.providerMessageId, null),
    );
    return 'SENT';
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await withTenant(tenantId, (db) => automationsRepo.markMessage(db, tenantId, reserved.id, 'FAILED', null, error));
    logger.warn({ tenantId, template: msg.templateKey, error }, 'message failed');
    return 'FAILED';
  }
}

export const automationsService = {
  async seedDefaults(db: Db, tenantId: string) {
    for (const r of DEFAULT_RULES) await automationsRepo.insertDefault(db, tenantId, r);
  },

  list(ctx: TenantCtx) {
    return withTenant(ctx, async (db) => ({
      rules: await automationsRepo.list(db, ctx.tenantId),
      recentMessages: await automationsRepo.messages(db, ctx.tenantId, 50),
    }));
  },

  update(ctx: TenantCtx, id: string, patch: { isEnabled: boolean; channel: Channel; params: Record<string, number> }) {
    return withTenant(ctx, async (db) => {
      const rules = await automationsRepo.list(db, ctx.tenantId);
      if (!rules.some((r) => r.id === id)) throw notFound('Automation');
      return automationsRepo.update(db, ctx.tenantId, id, patch);
    });
  },

  /** Daily job per tenant. */
  async runDaily(tenantId: string, today: string) {
    const tenant = await tenantLookup.byId(tenantId);
    if (!tenant) return { sent: 0 };
    const gymName = tenant.name;
    const { rules, expiring, dues, birthdays, absent } = await withTenant(tenantId, async (db) => {
      const rules = (await automationsRepo.list(db, tenantId)).filter((r) => r.isEnabled);
      const rule = (t: AutomationRule['trigger']) => rules.find((r) => r.trigger === t);
      const exp = rule('MEMBERSHIP_EXPIRING');
      const due = rule('DUE_PENDING');
      const abs = rule('ABSENT_DAYS');
      return {
        rules,
        expiring: exp
          ? await membershipsService.expiring(db, tenantId, today, exp.params.daysBefore ?? 7, null, 5000)
          : [],
        dues: due ? await automationsRepo.dueOn(db, tenantId, addDays(today, -(due.params.daysAfterDue ?? 0))) : [],
        birthdays: rule('BIRTHDAY') ? await automationsRepo.birthdays(db, tenantId, today) : [],
        absent: abs ? await automationsRepo.absent(db, tenantId, today, abs.params.days ?? 7, tenant.timezone) : [],
      };
    });
    const channelOf = (t: AutomationRule['trigger']) => rules.find((r) => r.trigger === t)!.channel;
    let sent = 0;
    const count = (r: string) => (r === 'SENT' ? sent++ : 0);

    const daysBefore = rules.find((r) => r.trigger === 'MEMBERSHIP_EXPIRING')?.params.daysBefore ?? 7;
    for (const e of expiring) {
      // Remind at N days, 3 days and on the last day – each exactly once per membership.
      const left = Math.round((Date.parse(e.endDate) - Date.parse(today)) / 86_400_000);
      if (![daysBefore, 3, 0].includes(left)) continue;
      count(
        await deliver(tenantId, {
          memberId: e.memberId,
          channel: channelOf('MEMBERSHIP_EXPIRING'),
          to: e.phone,
          templateKey: 'membership_expiring',
          vars: { name: e.fullName, gymName, end: e.endDate, days: left },
          dedupeKey: `expiring:${e.membershipId}:${left}`,
        }),
      );
    }
    for (const d of dues) {
      count(
        await deliver(tenantId, {
          memberId: d.memberId,
          channel: channelOf('DUE_PENDING'),
          to: d.phone,
          templateKey: 'dues_reminder',
          vars: {
            name: d.fullName,
            gymName,
            amount: formatINR(d.balancePaise),
            invoice: d.invoiceNumber,
            due: d.dueDate,
          },
          dedupeKey: `due:${d.invoiceId}:${today}`,
        }),
      );
    }
    for (const b of birthdays) {
      count(
        await deliver(tenantId, {
          memberId: b.memberId,
          channel: channelOf('BIRTHDAY'),
          to: b.phone,
          templateKey: 'birthday',
          vars: { name: b.fullName, gymName },
          dedupeKey: `birthday:${b.memberId}:${today.slice(0, 4)}`,
        }),
      );
    }
    for (const a of absent) {
      count(
        await deliver(tenantId, {
          memberId: a.memberId,
          channel: channelOf('ABSENT_DAYS'),
          to: a.phone,
          templateKey: 'absent',
          vars: { name: a.fullName, gymName },
          dedupeKey: `absent:${a.memberId}:${today}`,
        }),
      );
    }
    return { sent };
  },

  // ── transactional notifications (jobs) ──
  async memberWelcome(tenantId: string, memberId: string) {
    const tenant = await tenantLookup.byId(tenantId);
    const [m] = await withTenant(tenantId, (db) => membersService.contacts(db, tenantId, [memberId]));
    if (!tenant || !m) return;
    const enabled = await withTenant(tenantId, async (db) =>
      (await automationsRepo.list(db, tenantId)).find((r) => r.trigger === 'WELCOME' && r.isEnabled),
    );
    if (!enabled) return;
    await deliver(tenantId, {
      memberId,
      channel: enabled.channel,
      to: m.phone,
      templateKey: 'welcome',
      vars: { name: m.fullName, gymName: tenant.name, gymCode: tenant.gymCode },
      dedupeKey: `welcome:${memberId}`,
    });
  },

  async membershipAssigned(tenantId: string, membershipId: string) {
    const tenant = await tenantLookup.byId(tenantId);
    const data = await withTenant(tenantId, async (db) => {
      const ms = await membershipsService.getById(db, tenantId, membershipId);
      if (!ms) return null;
      const [m] = await membersService.contacts(db, tenantId, [ms.memberId]);
      const inv = ms.invoiceId ? await billingService.detailIn(db, { tenantId }, ms.invoiceId) : null;
      return m ? { ms, m, inv } : null;
    });
    if (!tenant || !data) return;
    await deliver(tenantId, {
      memberId: data.m.id,
      channel: 'WHATSAPP',
      to: data.m.phone,
      templateKey: 'membership_assigned',
      vars: {
        name: data.m.fullName,
        plan: data.ms.planName,
        gymName: tenant.name,
        start: data.ms.startDate,
        end: data.ms.endDate,
        invoice: data.inv?.invoiceNumber ?? '-',
      },
      dedupeKey: `assigned:${membershipId}`,
    });
  },

  async paymentReceived(tenantId: string, paymentId: string) {
    const tenant = await tenantLookup.byId(tenantId);
    const data = await withTenant(tenantId, async (db) => {
      const pay = await billingService.paymentWithInvoice(db, tenantId, paymentId);
      if (!pay?.memberId) return null;
      const [m] = await membersService.contacts(db, tenantId, [pay.memberId]);
      return m ? { pay, m } : null;
    });
    if (!tenant || !data) return;
    await deliver(tenantId, {
      memberId: data.m.id,
      channel: 'WHATSAPP',
      to: data.m.phone,
      templateKey: 'payment_received',
      vars: {
        name: data.m.fullName,
        amount: formatINR(data.pay.amountPaise),
        gymName: tenant.name,
        invoice: data.pay.invoiceNumber,
      },
      dedupeKey: `payment:${paymentId}`,
    });
  },
};
