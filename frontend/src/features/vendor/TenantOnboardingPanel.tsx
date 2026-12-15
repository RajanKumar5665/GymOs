import { sharedGymUrl } from '../../lib/gym-path';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { TenantDetail, TenantLifecycle, VendorMe } from '@gymos/shared';
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, Select } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { PaymentSetupPanel } from './PaymentSetupPanel';

interface Checklist {
  revision: number;
  transitions: TenantLifecycle[];
  domainVerified: boolean;
  checks: {
    code: string;
    label: string;
    mode: string;
    requiredFor: TenantLifecycle[];
    ready: boolean;
    evidence?: string;
  }[];
}

export function TenantOnboardingPanel({
  tenant,
  role,
  onChange,
}: {
  tenant: TenantDetail;
  role: VendorMe['role'];
  onChange: () => void;
}) {
  const cache = useQueryClient();
  const path = `/platform/tenants/${tenant.id}`;
  const key = [path, 'checklist'];
  const checklist = useQuery({ queryKey: key, queryFn: () => api.get<Checklist>(`${path}/go-live`) });
  const [transition, setTransition] = useState<TenantLifecycle | ''>('');
  const [reason, setReason] = useState('');
  const [check, setCheck] = useState('RESTORE');
  const [evidence, setEvidence] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const canConfigure = role !== 'FINANCE' && tenant.lifecycle !== 'CLOSED';
  const update = (state: Checklist) => {
    cache.setQueryData(key, state);
    onChange();
  };

  const verifyDomain = useMutation({
    mutationFn: () => api.post<Checklist>(`${path}/sites/verify`),
    onSuccess: update,
  });
  const refresh = useMutation({ mutationFn: () => api.post<Checklist>(`${path}/go-live/refresh`), onSuccess: update });
  const manual = useMutation({
    mutationFn: () => api.post<Checklist>(`${path}/go-live/checks`, { code: check, evidence }),
    onSuccess: (state) => {
      setEvidence('');
      update(state);
    },
  });
  const status = useMutation({
    mutationFn: () =>
      api.post<Checklist>(`${path}/status`, {
        status: transition,
        revision: checklist.data?.revision,
        reason: reason || undefined,
      }),
    onSuccess: (state) => {
      setReason('');
      setTransition('');
      update(state);
    },
  });
  const sync = useMutation({
    mutationFn: () => api.post<{ added: number }>(`${path}/master-lists/sync`),
    onSuccess: (result) => setSyncMessage(`${result.added} new values added.`),
  });
  const error = checklist.error ?? verifyDomain.error ?? refresh.error ?? manual.error ?? status.error ?? sync.error;

  return (
    <div className="mb-4 grid gap-4 lg:grid-cols-2">
      <Card title="Gym website">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt>Gym address</dt>
          <dd>{sharedGymUrl(tenant.slug, tenant.domain?.hostname, tenant.domain?.kind) ?? tenant.domain?.hostname}</dd>
          <dt>Mode</dt>
          <dd>{sharedGymUrl(tenant.slug, tenant.domain?.hostname, tenant.domain?.kind) ? 'Free GymOS link' : tenant.domain?.kind}</dd>
          <dt>Renewal</dt>
          <dd>{tenant.domain?.renewalOwner}</dd>
          <dt>Languages</dt>
          <dd>{tenant.languages?.map((language) => (language === 'hi' ? 'Hindi' : 'English')).join(', ')}</dd>
        </dl>
        {!checklist.data?.domainVerified && tenant.domain?.verificationCode && (
          <div className="mt-4 space-y-2 text-sm">
            <p>Add this DNS TXT record after configuring HTTPS and ingress for the gym address.</p>
            <p className="break-all">
              <code>_gymos-verification.{tenant.domain.hostname}</code>
            </p>
            <p className="break-all">
              <code>{tenant.domain.verificationCode}</code>
            </p>
            {canConfigure && (
              <Button size="sm" loading={verifyDomain.isPending} onClick={() => verifyDomain.mutate()}>
                Verify DNS
              </Button>
            )}
          </div>
        )}
        {canConfigure && (
          <div className="mt-4 border-t border-slate-200 pt-3">
            <Button size="sm" variant="secondary" loading={sync.isPending} onClick={() => sync.mutate()}>
              Add missing master values
            </Button>
            {syncMessage && (
              <p role="status" className="mt-1 text-sm">
                {syncMessage}
              </p>
            )}
          </div>
        )}
      </Card>
      <Card
        title="Go-live checklist"
        actions={
          <Button variant="secondary" size="sm" loading={refresh.isPending} onClick={() => refresh.mutate()}>
            Refresh
          </Button>
        }
      >
        {error && <ErrorBox error={errorMessage(error)} />}
        {checklist.isLoading ? (
          <Loading />
        ) : (
          <ul className="space-y-2 text-sm">
            {checklist.data?.checks.map((item) => (
              <li key={item.code} className="flex items-start justify-between gap-2">
                <div>
                  <p>{item.label}</p>
                  {item.evidence && <p className="text-xs text-slate-600">{item.evidence}</p>}
                </div>
                <Badge color={item.ready ? 'green' : item.requiredFor.length ? 'amber' : 'slate'}>
                  {item.ready
                    ? 'Ready'
                    : !item.requiredFor.length
                      ? 'Advisory'
                      : item.mode === 'MANUAL'
                        ? 'Needs evidence'
                        : 'Pending'}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {canConfigure && (
          <form
            className="mt-4 space-y-2 border-t border-slate-200 pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              manual.mutate();
            }}
          >
            <Field label="Manual check">
              <Select value={check} onChange={(event) => setCheck(event.target.value)}>
                <option value="RESTORE">Restore drill</option>
                <option value="HANDOVER">Owner handover</option>
              </Select>
            </Field>
            <Field label="Evidence">
              <Input
                minLength={5}
                maxLength={500}
                required
                value={evidence}
                onChange={(event) => setEvidence(event.target.value)}
              />
            </Field>
            <Button size="sm" type="submit" loading={manual.isPending}>
              Save evidence
            </Button>
          </form>
        )}
        {role === 'SUPER_ADMIN' && !!checklist.data?.transitions.length && (
          <form
            className="mt-4 space-y-2 border-t border-slate-200 pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              status.mutate();
            }}
          >
            <Field label="Change status">
              <Select
                value={transition}
                onChange={(event) => setTransition(event.target.value as TenantLifecycle | '')}
              >
                <option value="">Choose status</option>
                {checklist.data.transitions.map((next) => (
                  <option key={next}>{next}</option>
                ))}
              </Select>
            </Field>
            {transition && (
              <Field label="Reason">
                <Input
                  minLength={3}
                  maxLength={500}
                  required={transition === 'PAUSED' || transition === 'CLOSED'}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>
            )}
            <Button
              size="sm"
              type="submit"
              variant={transition === 'CLOSED' ? 'danger' : 'primary'}
              disabled={!transition}
              loading={status.isPending}
            >
              Apply status
            </Button>
          </form>
        )}
      </Card>
      <PaymentSetupPanel tenantId={tenant.id} editable={canConfigure} />
    </div>
  );
}
