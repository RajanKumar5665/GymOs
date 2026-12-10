import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { LuMessageSquareText } from 'react-icons/lu';
import { Badge, Button, Card, ErrorBox } from '../../../components/ui';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';

interface Preference {
  enabled: boolean;
  configured: boolean;
}
interface Delivery {
  state: string;
  reason: string | null;
  updatedAt: string;
}
const states: Record<string, string> = {
  QUEUED: 'Queued',
  SENDING: 'Sending',
  RETRY: 'Waiting to retry',
  ACCEPTED: 'Accepted by Meta',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  READ: 'Read',
  SKIPPED: 'Skipped',
  FAILED: 'Failed',
  UNKNOWN: 'Unconfirmed',
};
const reasons: Record<string, string> = {
  NO_OPT_IN: 'The member has not opted in to WhatsApp invoices.',
  PHONE_NOT_CONFIRMED: 'Confirm consent again for the member’s current mobile number.',
  CONFIG_MISSING: 'The WhatsApp sender is not configured.',
  INVOICE_UNAVAILABLE: 'The invoice, member or gym could no longer receive this notification.',
  RATE_LIMITED: 'Meta rate-limited the request.',
  PROVIDER_REJECTED: 'Meta rejected the message. Check the sender and utility template configuration.',
  DELIVERY_FAILED: 'Meta reported a delivery failure.',
  PROVIDER_RESPONSE_UNCERTAIN:
    'The send result could not be confirmed. Delivery receipts can still update this status.',
};

export function InvoiceWhatsAppPreference({ memberId, editable }: { memberId: string; editable: boolean }) {
  const path = '/admin/invoice-whatsapp/members/' + memberId;
  const key = ['invoice-whatsapp', path];
  const cache = useQueryClient();
  const [confirmed, setConfirmed] = useState(false);
  const preference = useQuery({ queryKey: key, queryFn: () => api.get<Preference>(path) });
  const update = useMutation({
    mutationFn: (enabled: boolean) => api.put<Preference>(path, { enabled }),
    onSuccess: (next) => {
      cache.setQueryData(key, next);
      setConfirmed(false);
    },
  });
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <LuMessageSquareText aria-hidden /> WhatsApp invoices
        </span>
      }
      className="mb-4"
    >
      {preference.error ? (
        <ErrorBox error={preference.error} />
      ) : !preference.data ? (
        <p>Checking preference…</p>
      ) : (
        <>
          <p className="text-sm text-slate-700" role="status">
            {preference.data.enabled ? 'Member opted in' : 'Member has not opted in'}
          </p>
          {!preference.data.configured && (
            <p className="mt-1 text-sm text-slate-600">
              The WhatsApp sender needs to be configured before invoices can be delivered.
            </p>
          )}
          {editable && (
            <div className="mt-3 space-y-3">
              {!preference.data.enabled && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
                  The member agreed to receive invoice notifications on WhatsApp at their current mobile number.
                </label>
              )}
              <Button
                size="sm"
                variant="secondary"
                loading={update.isPending}
                disabled={!preference.data.enabled && !confirmed}
                onClick={() => update.mutate(!preference.data.enabled)}
              >
                {preference.data.enabled ? 'Revoke consent' : 'Record consent'}
              </Button>
              {update.error && <ErrorBox error={update.error} />}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

export function InvoiceWhatsAppDelivery({ invoiceId }: { invoiceId: string }) {
  const delivery = useQuery({
    queryKey: ['invoice-whatsapp-delivery', invoiceId],
    queryFn: () => api.get<Delivery | null>('/admin/invoice-whatsapp/invoices/' + invoiceId),
    refetchInterval: (query) =>
      ['QUEUED', 'SENDING', 'RETRY', 'ACCEPTED', 'SENT'].includes(query.state.data?.state ?? '') ? 5000 : false,
  });
  return (
    <div className="no-print mx-auto mb-4 max-w-3xl rounded-lg border border-slate-200 bg-white p-4 text-sm">
      <p className="flex items-center gap-2 font-semibold">
        <LuMessageSquareText aria-hidden /> WhatsApp delivery
      </p>
      {delivery.error ? (
        <ErrorBox error={delivery.error} />
      ) : delivery.data ? (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge
              color={
                ['DELIVERED', 'READ'].includes(delivery.data.state)
                  ? 'green'
                  : delivery.data.state === 'FAILED'
                    ? 'red'
                    : 'slate'
              }
            >
              {states[delivery.data.state] ?? delivery.data.state}
            </Badge>
            <span className="text-slate-500">{formatDateTime(delivery.data.updatedAt)}</span>
          </div>
          {delivery.data.reason && (
            <p className="mt-1 text-slate-600">{reasons[delivery.data.reason] ?? 'Delivery status needs review.'}</p>
          )}
        </>
      ) : (
        <p className="mt-1 text-slate-600">
          {delivery.isPending ? 'Checking delivery…' : 'No WhatsApp delivery recorded.'}
        </p>
      )}
    </div>
  );
}
