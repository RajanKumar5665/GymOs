-- 0008 – link refunds (negative payments) to the payment they reverse.
ALTER TABLE gym.payments ADD COLUMN refund_of_payment_id uuid;
ALTER TABLE gym.payments ADD CONSTRAINT payments_refund_sign_chk
  CHECK ((refund_of_payment_id IS NULL AND amount_paise > 0) OR (refund_of_payment_id IS NOT NULL AND amount_paise < 0));
CREATE INDEX payments_refund_of_idx ON gym.payments (tenant_id, refund_of_payment_id) WHERE refund_of_payment_id IS NOT NULL;
