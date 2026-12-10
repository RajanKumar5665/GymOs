import { sql, type Db } from '../../db/sql';

export interface PaymentSetup {
  enabled: boolean;
  configured: boolean;
  testedAt: Date | null;
  result: 'ACCEPTED' | 'REJECTED' | null;
}

export const paymentSetupRepo = {
  get: (db: Db, id: string) =>
    db.one<PaymentSetup>(
      sql`
    SELECT COALESCE(p.is_enabled, false) AS enabled, c.id IS NOT NULL AS configured,
      c.tested_at AS "testedAt", c.test_result AS result
    FROM platform.tenants AS t
    LEFT JOIN platform.tenant_payment_settings AS p ON p.tenant_id = t.id
    LEFT JOIN platform.integration_credentials AS c ON c.tenant_id = t.id AND c.provider = 'RAZORPAY'
    WHERE t.id = $1`,
      [id],
    ),
  setEnabled: (db: Db, id: string, enabled: boolean) =>
    db.exec(
      sql`
    INSERT INTO platform.tenant_payment_settings (tenant_id, is_enabled) VALUES ($1, $2)
    ON CONFLICT (tenant_id) DO UPDATE SET is_enabled = EXCLUDED.is_enabled`,
      [id, enabled],
    ),
  saveCredential: (db: Db, id: string, secret: string) =>
    db.exec(
      sql`
    INSERT INTO platform.integration_credentials (tenant_id, provider, secret_enc) VALUES ($1, 'RAZORPAY', $2)
    ON CONFLICT (tenant_id, provider) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, test_result = NULL, tested_at = NULL`,
      [id, secret],
    ),
  credential: (db: Db, id: string) =>
    db.maybeOne<{ ciphertext: string }>(
      sql`
    SELECT secret_enc AS ciphertext FROM platform.integration_credentials WHERE tenant_id = $1 AND provider = 'RAZORPAY'`,
      [id],
    ),
  acceptedCredential: (db: Db, id: string) =>
    db.maybeOne<{ ciphertext: string }>(
      sql`
    SELECT c.secret_enc AS ciphertext FROM platform.integration_credentials c
    JOIN platform.tenant_payment_settings s ON s.tenant_id = c.tenant_id
    WHERE c.tenant_id = $1 AND c.provider = 'RAZORPAY' AND c.test_result = 'ACCEPTED' AND s.is_enabled`,
      [id],
    ),
  tested: (db: Db, id: string, ciphertext: string, result: PaymentSetup['result']) =>
    db.exec(
      sql`
    UPDATE platform.integration_credentials SET tested_at = now(), test_result = $3
    WHERE tenant_id = $1 AND provider = 'RAZORPAY' AND secret_enc = $2`,
      [id, ciphertext, result],
    ),
};
