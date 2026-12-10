/** Dialogs shared by several gym pages: sell a membership, collect a payment. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  PAYMENT_METHODS,
  formatINR,
  rupeesToPaise,
  type InvoiceDetail,
  type Membership,
  type MembershipPlan,
  type PaymentMethod,
} from '@gymos/shared';
import { api, errorMessage, newIdempotencyKey } from '../../lib/api';
import { titleCase, todayISO } from '../../lib/format';
import { Button, ErrorBox, Field, Input, Modal, Select } from '../../components/ui';
import { useGym } from './GymApp';

export function usePlans(activeOnly = true) {
  return useQuery({
    queryKey: ['plans', activeOnly],
    queryFn: () => api.get<MembershipPlan[]>('/gym/membership-plans', { active: activeOnly }),
  });
}

function PaymentFields({
  amount,
  setAmount,
  method,
  setMethod,
  reference,
  setReference,
  max,
}: {
  amount: string;
  setAmount: (v: string) => void;
  method: PaymentMethod;
  setMethod: (v: PaymentMethod) => void;
  reference: string;
  setReference: (v: string) => void;
  max?: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Amount received (₹)" hint={max !== undefined ? `Balance ${formatINR(max)}` : undefined}>
        <Input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label="Method">
        <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
          {PAYMENT_METHODS.filter((m) => m !== 'ONLINE').map((m) => (
            <option key={m} value={m}>
              {titleCase(m)}
            </option>
          ))}
        </Select>
      </Field>
      {method !== 'CASH' && (
        <div className="col-span-2">
          <Field label="Reference (UTR / txn id)">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </div>
      )}
    </div>
  );
}

/** Sell or renew a membership. Generates a GST invoice and optionally records a (partial) payment. */
export function SellMembershipModal({
  memberId,
  open,
  onClose,
  onDone,
}: {
  memberId: string;
  open: boolean;
  onClose: () => void;
  onDone?: (r: { membership: Membership; invoice: InvoiceDetail }) => void;
}) {
  const qc = useQueryClient();
  const plans = usePlans();
  const { has } = useGym();
  const [planId, setPlanId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [discount, setDiscount] = useState('0');
  const [couponCode, setCouponCode] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [reference, setReference] = useState('');
  const [key] = useState(newIdempotencyKey);
  const plan = plans.data?.find((p) => p.id === (planId || plans.data?.[0]?.id));
  const coupon = useMutation({
    mutationFn: (args: { planId: string; code: string }) =>
      api.get<{ discountPaise: number; totalPaise: number }>('/admin/members/' + memberId + '/coupon-quote', args),
  });
  const couponQuote =
    coupon.variables?.planId === plan?.id && coupon.variables?.code === couponCode.trim() ? coupon.data : undefined;
  const total = useMemo(() => {
    if (couponQuote) return couponQuote.totalPaise;
    if (!plan) return 0;
    const price = Math.max(0, plan.pricePaise - rupeesToPaise(discount || '0'));
    return plan.priceIncludesGst ? price : price + Math.round((price * plan.gstRateBp) / 10_000);
  }, [plan, discount, couponQuote]);

  const sell = useMutation({
    mutationFn: () => {
      const paid = amount === '' ? total : rupeesToPaise(amount);
      return api.post<{ membership: Membership; invoice: InvoiceDetail }>(
        `/gym/members/${memberId}/memberships`,
        {
          planId: plan!.id,
          ...(startDate ? { startDate } : {}),
          ...(couponQuote ? { couponCode: couponCode.trim() } : { discountPaise: rupeesToPaise(discount || '0') }),
          ...(paid > 0 ? { payment: { amountPaise: paid, method, ...(reference ? { reference } : {}) } } : {}),
        },
        { 'Idempotency-Key': key },
      );
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['member', memberId] });
      qc.invalidateQueries({ queryKey: ['memberships', memberId] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['members'] });
      onDone?.(r);
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={onClose} title="Sell / renew membership">
      <div className="space-y-3">
        <Field label="Plan">
          <Select value={plan?.id ?? ''} onChange={(e) => setPlanId(e.target.value)}>
            {plans.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.durationDays} days · {formatINR(p.pricePaise)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date" hint="Blank = continue after current plan">
            <Input type="date" min={todayISO()} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Discount (₹)">
            <Input
              type="number"
              min="0"
              value={discount}
              disabled={Boolean(couponCode.trim())}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </Field>
        </div>
        {has('coupons') && (
          <Field label="Coupon code">
            <div className="flex gap-2">
              <Input
                value={couponCode}
                maxLength={25}
                onChange={(event) => {
                  setCouponCode(event.target.value.toUpperCase());
                  setAmount('');
                  setDiscount('0');
                  coupon.reset();
                }}
              />
              <Button
                variant="secondary"
                disabled={!plan || couponCode.trim().length < 3}
                loading={coupon.isPending}
                onClick={() => {
                  if (plan) coupon.mutate({ planId: plan.id, code: couponCode.trim() });
                }}
              >
                Apply
              </Button>
            </div>
            {coupon.error && <ErrorBox error={coupon.error} />}
            {couponQuote && (
              <p role="status" className="text-xs text-brand-700">
                Coupon applied · {formatINR(couponQuote.discountPaise)} discount
              </p>
            )}
          </Field>
        )}
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
          Total incl. GST: <b>{formatINR(total)}</b>
        </div>
        <PaymentFields
          amount={amount === '' ? String(total / 100) : amount}
          setAmount={setAmount}
          method={method}
          setMethod={setMethod}
          reference={reference}
          setReference={setReference}
        />
        <p className="text-xs text-slate-500">
          Enter less than the total to record a part-payment – the rest becomes a due.
        </p>
        {sell.error && <ErrorBox error={errorMessage(sell.error)} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => sell.mutate()}
            loading={sell.isPending}
            disabled={!plan || Boolean(couponCode.trim() && !couponQuote)}
          >
            Create invoice
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function CollectPaymentModal({
  invoice,
  open,
  onClose,
}: {
  invoice: { id: string; balancePaise: number; invoiceNumber: string };
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(String(invoice.balancePaise / 100));
  const [method, setMethod] = useState<PaymentMethod>('UPI');
  const [reference, setReference] = useState('');
  const [key] = useState(newIdempotencyKey);
  const pay = useMutation({
    mutationFn: () =>
      api.post(
        `/gym/invoices/${invoice.id}/payments`,
        { amountPaise: rupeesToPaise(amount), method, ...(reference ? { reference } : {}) },
        { 'Idempotency-Key': key },
      ),
    onSuccess: () => {
      qc.invalidateQueries();
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={onClose} title={`Collect payment · ${invoice.invoiceNumber}`}>
      <div className="space-y-3">
        <PaymentFields
          amount={amount}
          setAmount={setAmount}
          method={method}
          setMethod={setMethod}
          reference={reference}
          setReference={setReference}
          max={invoice.balancePaise}
        />
        {pay.error && <ErrorBox error={errorMessage(pay.error)} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => pay.mutate()} loading={pay.isPending}>
            Record payment
          </Button>
        </div>
      </div>
    </Modal>
  );
}
