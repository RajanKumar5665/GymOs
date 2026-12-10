import { vendorDb, withVendor } from '../../db/sql';
import { verifyRazorpayCredentials } from '../../integrations/razorpay';
import type { VendorCtx } from '../../lib/context';
import { decrypt, encrypt } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { audit } from '../platform/audit.repo';
import { onboardingRepo } from './onboarding.repo';
import { paymentSetupRepo as repo } from './payment-setup.repo';

interface Credentials {
  keyId: string;
  keySecret: string;
  webhookSecret?: string;
}
export const paymentSetupService = {
  async checkoutCredentials(id: string): Promise<(Credentials & { webhookSecret: string }) | null> {
    const record = await repo.acceptedCredential(vendorDb(), id);
    if (!record) return null;
    const credentials = JSON.parse(decrypt(record.ciphertext)) as Credentials;
    return credentials.webhookSecret ? { ...credentials, webhookSecret: credentials.webhookSecret } : null;
  },
  async webhookSecret(id: string): Promise<string | null> {
    const record = await repo.credential(vendorDb(), id);
    return record ? ((JSON.parse(decrypt(record.ciphertext)) as Credentials).webhookSecret ?? null) : null;
  },
  get: (id: string) => repo.get(vendorDb(), id),
  save(ctx: VendorCtx, id: string, input: { enabled: boolean; credentials?: Credentials }) {
    return withVendor(async (db) => {
      await onboardingRepo.lock(db, id);
      const state = await onboardingRepo.state(db, id);
      if (state.lifecycle === 'CLOSED') throw new AppError('CONFLICT', 'This gym is closed');
      if (input.credentials) await repo.saveCredential(db, id, encrypt(JSON.stringify(input.credentials)));
      if (input.enabled && !(await repo.credential(db, id)))
        throw new AppError('VALIDATION_FAILED', 'Provide the Razorpay credentials before enabling this provider');
      await repo.setEnabled(db, id, input.enabled);
      await audit(db, ctx.actor, {
        tenantId: id,
        action: 'tenant.payments.configure',
        after: { enabled: input.enabled, credentialsUpdated: !!input.credentials },
      });
      return repo.get(db, id);
    });
  },
  async test(ctx: VendorCtx, id: string) {
    const record = await repo.credential(vendorDb(), id);
    if (!record) throw new AppError('VALIDATION_FAILED', 'Configure Razorpay before testing it');
    const valid = await verifyRazorpayCredentials(JSON.parse(decrypt(record.ciphertext)) as Credentials);
    return withVendor(async (db) => {
      await onboardingRepo.lock(db, id);
      if (!(await repo.tested(db, id, record.ciphertext, valid ? 'ACCEPTED' : 'REJECTED'))) {
        throw new AppError('CONFLICT', 'Credentials changed during verification. Run the test again.');
      }
      await audit(db, ctx.actor, { tenantId: id, action: 'tenant.payments.test', after: { accepted: valid } });
      return repo.get(db, id);
    });
  },
};
