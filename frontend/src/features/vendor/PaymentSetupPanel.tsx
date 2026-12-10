import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, ErrorBox, Field, Input, Loading } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';

interface Setup {
  configured: boolean;
  enabled: boolean;
  result: 'ACCEPTED' | 'REJECTED' | null;
}

export function PaymentSetupPanel({ tenantId, editable }: { tenantId: string; editable: boolean }) {
  const path = `/platform/tenants/${tenantId}`;
  const cache = useQueryClient();
  const query = useQuery({ queryKey: [path, 'payments'], queryFn: () => api.get<Setup>(`${path}/payments`) });
  const [enabled, setEnabled] = useState<boolean>();
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  function update(result: Setup) {
    cache.setQueryData([path, 'payments'], result);
    void cache.invalidateQueries({ queryKey: [path, 'checklist'] });
  }
  const save = useMutation({
    mutationFn: () =>
      api.put<Setup>(`${path}/payments`, {
        enabled: enabled ?? query.data?.enabled ?? false,
        credentials:
          keyId || keySecret || webhookSecret
            ? { keyId, keySecret, webhookSecret: webhookSecret || undefined }
            : undefined,
      }),
    onSuccess: (result) => {
      setKeyId('');
      setKeySecret('');
      setWebhookSecret('');
      setEnabled(undefined);
      update(result);
    },
  });
  const test = useMutation({
    mutationFn: () => api.post<Setup>(`${path}/integration/test`, { provider: 'RAZORPAY' }),
    onSuccess: update,
  });
  const error = query.error ?? save.error ?? test.error;
  return (
    <Card title="Razorpay setup">
      {error && <ErrorBox error={errorMessage(error)} />}
      {query.isLoading ? (
        <Loading />
      ) : (
        query.data && (
          <>
            <p className="mb-3 text-sm">
              {query.data.configured ? 'Credentials saved' : 'Credentials needed'}.{' '}
              {query.data.result === 'ACCEPTED'
                ? 'Razorpay accepted the verification request.'
                : query.data.result === 'REJECTED'
                  ? 'Verification failed.'
                  : 'Verification pending.'}
            </p>
            {editable && (
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  save.mutate();
                }}
              >
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={enabled ?? query.data.enabled}
                    onChange={(event) => setEnabled(event.target.checked)}
                  />
                  Enable Razorpay for this gym
                </label>
                <Field label="Key ID">
                  <Input
                    value={keyId}
                    autoComplete="off"
                    onChange={(event) => setKeyId(event.target.value)}
                    required={!!keySecret || !!webhookSecret}
                  />
                </Field>
                <Field label="Key secret">
                  <Input
                    type="password"
                    value={keySecret}
                    autoComplete="new-password"
                    onChange={(event) => setKeySecret(event.target.value)}
                    required={!!keyId || !!webhookSecret}
                  />
                </Field>
                <Field
                  label="Webhook secret"
                  hint="Required for member checkout. Use the same secret configured in Razorpay."
                >
                  <Input
                    type="password"
                    value={webhookSecret}
                    minLength={16}
                    maxLength={160}
                    autoComplete="new-password"
                    onChange={(event) => setWebhookSecret(event.target.value)}
                  />
                </Field>
                <p className="break-all text-xs text-slate-600">
                  Webhook path <code>{'/api/v1/webhooks/razorpay/' + tenantId}</code>
                </p>
                <div className="flex gap-2">
                  <Button type="submit" size="sm" loading={save.isPending}>
                    Save setup
                  </Button>
                  <Button
                    variant="secondary"
                    type="button"
                    size="sm"
                    loading={test.isPending}
                    disabled={!query.data.configured}
                    onClick={() => test.mutate()}
                  >
                    Test credentials
                  </Button>
                </div>
              </form>
            )}
          </>
        )
      )}
    </Card>
  );
}
