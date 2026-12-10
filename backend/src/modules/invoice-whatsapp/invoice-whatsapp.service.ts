import { createHmac } from 'node:crypto';
import { formatINR, uuid } from '@gymos/shared';
import { z } from 'zod';
import { config } from '../../config';
import { withTenant } from '../../db/sql';
import { validWhatsAppId, whatsappInvoice } from '../../integrations/whatsapp-invoice';
import type { JobRow } from '../../jobs/queue.repo';
import type { TenantCtx } from '../../lib/context';
import { safeEqual } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { billingService } from '../billing/billing.service';
import { membersService } from '../members/members.service';
import { audit } from '../platform/audit.repo';
import { tenantLookup } from '../platform/tenant-lookup.repo';
import { invoiceWhatsAppRepo as repo, type MessageStatus } from './invoice-whatsapp.repo';

const phone = /^\+[1-9]\d{7,14}$/;
const callbacks: Record<string, MessageStatus> = {
  sent: 'SENT',
  delivered: 'DELIVERED',
  read: 'READ',
  failed: 'FAILED',
};
const Receipt = z.object({
  id: z.string(),
  status: z.string(),
  recipient_id: z.string(),
  biz_opaque_callback_data: z.string(),
});
const Changes = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }).optional(),
            statuses: z.array(z.unknown()).optional(),
          }),
        }),
      ),
    }),
  ),
});

export const invoiceWhatsAppService = {
  preference(ctx: TenantCtx, memberId: string) {
    return withTenant(ctx, async (db) => {
      const member = await membersService.getIn(db, ctx, memberId);
      const record = await repo.preference(db, ctx.tenantId, memberId);
      return { enabled: !!record?.enabled && record.phone === member.phone, configured: whatsappInvoice.configured() };
    });
  },
  setPreference(ctx: TenantCtx, memberId: string, enabled: boolean) {
    return withTenant(ctx, async (db) => {
      const member = await membersService.getIn(db, ctx, memberId);
      if (enabled && !phone.test(member.phone))
        throw new AppError('VALIDATION_FAILED', 'Save a valid member mobile number first');
      const source = ctx.kind === 'STAFF' ? 'DESK' : 'APP';
      await repo.savePreference(db, ctx.tenantId, memberId, member.phone, enabled, source);
      await audit(db, ctx.actor, {
        tenantId: ctx.tenantId,
        action: 'member.whatsapp_invoice_preference',
        entityType: 'member',
        entityId: memberId,
        after: { enabled, source },
      });
      return { enabled, configured: whatsappInvoice.configured() };
    });
  },
  status(ctx: TenantCtx, invoiceId: string) {
    return withTenant(ctx, async (db) => {
      await billingService.assertInvoiceInScope(db, ctx, invoiceId);
      return repo.status(db, ctx.tenantId, invoiceId);
    });
  },
  async deliver(tenantId: string, invoiceId: string, job: Pick<JobRow, 'attempts' | 'maxAttempts'>) {
    const tenant = await tenantLookup.byId(tenantId);
    const claim = await withTenant(tenantId, async (db) => {
      const row = await repo.claim(db, tenantId, invoiceId);
      if (!row) {
        await repo.stale(db, tenantId, invoiceId);
        return null;
      }
      const reason =
        !tenant ||
        !['ACTIVE', 'TRIAL', 'PAST_DUE'].includes(tenant.status) ||
        row.memberStatus !== 'ACTIVE' ||
        !['ISSUED', 'PARTIALLY_PAID', 'PAID'].includes(row.invoiceStatus)
          ? 'INVOICE_UNAVAILABLE'
          : !row.enabled
            ? 'NO_OPT_IN'
            : row.optedPhone !== row.phone || !phone.test(row.phone)
              ? 'PHONE_NOT_CONFIRMED'
              : !whatsappInvoice.configured()
                ? 'CONFIG_MISSING'
                : null;
      if (reason) {
        await repo.finish(db, tenantId, row.id, 'SKIPPED', reason, null);
        return null;
      }
      await repo.start(db, tenantId, row.id, row.phone);
      return row;
    });
    if (!claim || !tenant) return;
    const result = await whatsappInvoice.send(claim.phone, `gymos.invoice.${tenantId}.${claim.id}`, [
      claim.name,
      tenant.name,
      claim.invoiceNumber,
      claim.date,
      formatINR(claim.total),
      formatINR(claim.total - claim.paid),
    ]);
    const retry = result.state === 'RETRY' && job.attempts < job.maxAttempts;
    const state = result.state === 'RETRY' && !retry ? 'FAILED' : result.state;
    await withTenant(tenantId, (db) =>
      repo.finish(
        db,
        tenantId,
        claim.id,
        state,
        'reason' in result ? result.reason : null,
        'id' in result ? result.id : null,
      ),
    );
    if (retry) throw new Error('WhatsApp invoice provider rate limited the request');
  },
  verifyWebhook(mode: unknown, token: unknown, challenge: unknown) {
    if (
      mode !== 'subscribe' ||
      typeof token !== 'string' ||
      typeof challenge !== 'string' ||
      !/^\d{1,200}$/.test(challenge) ||
      !config.WHATSAPP_VERIFY_TOKEN ||
      !safeEqual(token, config.WHATSAPP_VERIFY_TOKEN)
    ) {
      throw new AppError('FORBIDDEN', 'Invalid webhook verification');
    }
    return challenge;
  },
  async webhook(raw: Buffer, signature: string) {
    if (
      !config.WHATSAPP_APP_SECRET ||
      !safeEqual(signature, 'sha256=' + createHmac('sha256', config.WHATSAPP_APP_SECRET).update(raw).digest('hex'))
    ) {
      throw new AppError('FORBIDDEN', 'Invalid webhook signature');
    }
    const result = Changes.safeParse(JSON.parse(raw.toString('utf8')));
    if (!result.success) return;
    for (const entry of result.data.entry) {
      for (const change of entry.changes) {
        if (change.field !== 'messages' || change.value.metadata?.phone_number_id !== config.WHATSAPP_PHONE_NUMBER_ID)
          continue;
        for (const payload of change.value.statuses ?? []) {
          const receipt = Receipt.safeParse(payload);
          if (!receipt.success) continue;
          const { id, status, recipient_id, biz_opaque_callback_data } = receipt.data;
          const [system, kind, tenantId, deliveryId, ...extra] = biz_opaque_callback_data.split('.');
          if (
            system !== 'gymos' ||
            kind !== 'invoice' ||
            extra.length ||
            !uuid.safeParse(tenantId).success ||
            !uuid.safeParse(deliveryId).success ||
            !validWhatsAppId(id) ||
            !phone.test('+' + recipient_id)
          )
            continue;
          const state = Object.hasOwn(callbacks, status) ? callbacks[status] : undefined;
          if (state)
            await withTenant(tenantId!, (db) =>
              repo.receipt(db, tenantId!, deliveryId!, id, '+' + recipient_id, state),
            );
        }
      }
    }
  },
};
