import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { sharedGymUrl } from '../../lib/gym-path';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  TenantOnboardingInput,
  formatINR,
  TENANT_LIFECYCLES,
  type AuditLog,
  type SubscriptionPlan,
  type Tenant,
  type TenantDetail,
  type VendorMe,
} from '@gymos/shared';
import type { z } from 'zod';
import { api, errorMessage } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import {
  Badge,
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
  Table,
  Td,
} from '../../components/ui';
import { TenantOnboardingPanel } from './TenantOnboardingPanel';
import { OwnerContact } from './OwnerContact';
import { DataResidencyPanel } from './DataResidencyPanel';

export function TenantsPage({ canCreate }: { canCreate: boolean }) {
  const [q, setQ] = useState('');
  const [params, setParams] = useSearchParams();
  const status = TENANT_LIFECYCLES.find((key) => key === params.get('status')) ?? '';
  const setStatus = (value: string) => setParams(value ? { status: value } : {});
  const [pages, setPages] = useState<string[]>([]);
  const before = pages.at(-1);
  const { data, isLoading, error } = useQuery({
    queryKey: ['v-tenants', q, status, before],
    queryFn: () => api.page<Tenant & { lifecycle?: string }>('/platform/tenants', { q, status, before }),
  });
  return (
    <>
      <PageHeader
        title="Gyms"
        actions={
          canCreate && (
            <Link to="/gyms/new">
              <Button>+ Create gym</Button>
            </Link>
          )
        }
      />
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <Input
            aria-label="Search gyms"
            placeholder="Search gyms"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPages([]);
            }}
            className="max-w-sm"
          />
          <Select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPages([]);
            }}
            className="w-40"
          >
            <option value="">All statuses</option>
            {TENANT_LIFECYCLES.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </Select>
        </div>
        {error && <ErrorBox error={errorMessage(error)} />}
        {isLoading ? (
          <Loading />
        ) : (
          <Table head={['Gym', 'Slug', 'Plan', 'Status', 'Created']} empty={!data?.data.length}>
            {data?.data.map((t) => (
              <tr key={t.id} className="hover:bg-slate-50">
                <Td>
                  <Link to={`/gyms/${t.id}`} className="font-medium text-brand-700 hover:underline">
                    {t.name}
                  </Link>
                </Td>
                <Td className="text-slate-500">{t.slug}</Td>
                <Td>{t.planName ?? '—'}</Td>
                <Td>
                  <StatusBadge status={t.lifecycle ?? t.status} />
                </Td>
                <Td className="text-slate-500">{formatDate(t.createdAt)}</Td>
              </tr>
            ))}
          </Table>
        )}
        <div className="mt-3 flex gap-2">
          <Button variant="secondary" disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>
            Previous
          </Button>
          <Button
            variant="secondary"
            disabled={!data?.meta?.nextCursor}
            onClick={() => {
              if (data?.meta?.nextCursor) setPages([...pages, data.meta.nextCursor]);
            }}
          >
            Next
          </Button>
        </div>
      </Card>
    </>
  );
}

type CreateForm = z.input<typeof TenantOnboardingInput>;

export function CreateTenantPage() {
  const { data: domain } = useQuery({
    queryKey: ['public-domain'],
    queryFn: () => api.get<{ baseDomain: string }>('/public/config'),
  });
  const nav = useNavigate();
  const qc = useQueryClient();
  const plans = useQuery({ queryKey: ['v-plans'], queryFn: () => api.get<SubscriptionPlan[]>('/platform/plans') });
  const form = useForm<CreateForm, unknown, z.output<typeof TenantOnboardingInput>>({
    resolver: zodResolver(TenantOnboardingInput),
    defaultValues: {
      timezone: 'Asia/Kolkata',
      trialDays: 14,
      planCode: 'GROWTH',
      domain: { kind: 'SUBDOMAIN' },
      languages: ['en'],
    },
  });
  const sharedLinks = domain?.baseDomain.endsWith('.vercel.app');
  const create = useMutation({
    mutationFn: (body: unknown) => api.post<TenantDetail>('/platform/tenants', body),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ['v-tenants'] });
      nav(`/gyms/${t.id}`);
    },
  });
  const err = form.formState.errors;
  const slug = form.watch('slug');

  return (
    <>
      <PageHeader title="Create a gym" subtitle="Register a gym address, then create an invite link for its super admin." />
      <form onSubmit={form.handleSubmit((v) => create.mutate(v))} className="grid max-w-3xl gap-4 lg:grid-cols-2">
        <Card title="Gym">
          <div className="space-y-3">
            <Field label="Gym name" error={err.name?.message}>
              <Input {...form.register('name')} placeholder="Iron Club" />
            </Field>
            <Field
              label="Gym slug"
              error={err.slug?.message}
              hint={
                slug && domain && form.watch('domain.kind') === 'SUBDOMAIN'
                  ? (sharedLinks ? `https://${domain.baseDomain}/g/${slug}` : `${slug}.${domain.baseDomain}`)
                  : 'lowercase letters, numbers, hyphens'
              }
            >
              <Input {...form.register('slug')} placeholder="ironclub" />
            </Field>
            <Field label="Legal name (for GST invoices)" error={err.legalName?.message}>
              <Input {...form.register('legalName')} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="City" error={err.city?.message}>
                <Input {...form.register('city')} />
              </Field>
              <Field label="GST state code" error={err.stateCode?.message} hint="e.g. 07 = Delhi">
                <Input {...form.register('stateCode', { setValueAs: (value) => value || undefined })} maxLength={2} />
              </Field>
            </div>
            <Field label="GSTIN (optional)" error={err.gstin?.message}>
              <Input {...form.register('gstin')} />
            </Field>
            <Field label="Domain mode">
              <Select {...form.register('domain.kind')}>
                <option value="SUBDOMAIN" >{sharedLinks ? 'Free GymOS link' : 'GymOS subdomain'}</option>
                <option value="CUSTOM">Custom domain</option>
                <option value="EMBED">Embed on an existing domain</option>
              </Select>
            </Field>
            {form.watch('domain.kind') !== 'SUBDOMAIN' && (
              <Field label="Existing hostname">
                <Input {...form.register('domain.hostname')} placeholder="gym.example.com" />
              </Field>
            )}
            {form.watch('domain.kind') === 'CUSTOM' && (
              <Field label="Domain renewal owner">
                <Select {...form.register('domain.renewalOwner')}>
                  <option value="TENANT">Gym</option>
                  <option value="PLATFORM">GymOS</option>
                </Select>
              </Field>
            )}
            <fieldset className="flex gap-3 text-sm">
              <legend>Languages</legend>
              <label>
                <input type="checkbox" value="en" {...form.register('languages')} /> English
              </label>
              <label>
                <input type="checkbox" value="hi" {...form.register('languages')} /> Hindi
              </label>
            </fieldset>
          </div>
        </Card>
        <Card title="Gym super admin & subscription">
          <div className="space-y-3">
            <Field label="Owner name" error={err.ownerName?.message}>
              <Input {...form.register('ownerName')} />
            </Field>
            <Field label="Owner email" error={err.ownerEmail?.message}>
              <Input type="email" {...form.register('ownerEmail')} />
            </Field>
            <Field label="Owner mobile number (used to sign in)" error={err.ownerPhone?.message}>
              <Input
                required
                {...form.register('ownerPhone', { setValueAs: (v) => (v ? v : undefined) })}
                placeholder="98765 43210"
              />
            </Field>
            <Field label="Plan" error={err.planCode?.message}>
              <Select {...form.register('planCode')}>
                {plans.data?.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name} – {formatINR(p.pricePaise)}/month
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Trial days" error={err.trialDays?.message}>
              <Input type="number" {...form.register('trialDays', { valueAsNumber: true })} />
            </Field>
          </div>
        </Card>
        <div className="lg:col-span-2">
          {create.error && <ErrorBox error={errorMessage(create.error)} />}
          <Button type="submit" loading={create.isPending} className="mt-2">
            Create gym
          </Button>
        </div>
      </form>
    </>
  );
}

interface OwnerInvitation {
  inviteUrl: string;
  expiresAt: string;
  delivery: 'ACCEPTED' | 'FAILED' | 'DEVELOPMENT';
}

function IssuedInvitation({ invitation }: { invitation: OwnerInvitation }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div role="status" className="mb-3 space-y-2 rounded bg-brand-50 p-3 text-sm">
      <p>
        {invitation.delivery === 'ACCEPTED'
          ? 'Sent on WhatsApp. You can also share this link yourself.'
          : 'Not sent on WhatsApp. Copy this link and share it only with the owner.'}
      </p>
      <p className="break-all text-xs text-brand-700">{invitation.inviteUrl}</p>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(invitation.inviteUrl);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? 'Copied' : 'Copy link'}
        </Button>
        {copied === false && <span className="text-xs text-red-600">Could not copy. Select the link above.</span>}
      </div>
      <p className="text-xs text-stone-600">
        Works once, until {formatDateTime(invitation.expiresAt)}. It is shown only now. Creating another link cancels
        this one.
      </p>
    </div>
  );
}

export function TenantDetailPage({ role }: { role: VendorMe['role'] }) {
  const { id } = useParams();
  const qc = useQueryClient();
  const {
    data: t,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['v-tenant', id],
    queryFn: () => api.get<TenantDetail>(`/platform/tenants/${id}`),
    refetchInterval: (q) => (q.state.data?.status === 'PROVISIONING' ? 2000 : false),
  });
  const plans = useQuery({ queryKey: ['v-plans'], queryFn: () => api.get<SubscriptionPlan[]>('/vendor/plans') });
  const [statusModal, setStatusModal] = useState<'SUSPENDED' | 'ACTIVE' | 'ARCHIVED' | null>(null);
  const [reason, setReason] = useState('');
  const [issued, setIssued] = useState<OwnerInvitation | null>(null);

  const refresh = (d: TenantDetail) => qc.setQueryData(['v-tenant', id], d);
  const setStatus = useMutation({
    mutationFn: () => api.post<TenantDetail>(`/vendor/tenants/${id}/status`, { status: statusModal, reason }),
    onSuccess: (d) => (refresh(d), setStatusModal(null), setReason('')),
  });
  const setModule = useMutation({
    mutationFn: (o: { moduleKey: string; state: 'ENABLED' | 'DISABLED' | null }) =>
      api.put<TenantDetail>(`/platform/tenants/${id}/modules`, { overrides: [o] }),
    onSuccess: refresh,
  });
  const enablePlanModules = useMutation({
    mutationFn: (keys: string[]) =>
      api.put<TenantDetail>(`/platform/tenants/${id}/modules`, {
        overrides: keys.map((moduleKey) => ({ moduleKey, state: null })),
      }),
    onSuccess: refresh,
  });
  const changePlan = useMutation({
    mutationFn: (planCode: string) => api.put<TenantDetail>(`/vendor/tenants/${id}/subscription`, { planCode }),
    onSuccess: refresh,
  });
  const retry = useMutation({
    mutationFn: () => api.post<TenantDetail>(`/vendor/tenants/${id}/provisioning/retry`),
    onSuccess: refresh,
  });
  const invite = useMutation({
    mutationFn: () => api.post<OwnerInvitation>(`/platform/tenants/${id}/super-admin/invitation`),
    onSuccess: (r) => {
      setIssued(r);
      qc.invalidateQueries({ queryKey: ['v-tenant', id] });
    },
  });

  if (error) return <ErrorBox error={errorMessage(error)} />;
  if (isLoading || !t) return <Loading />;
  const offInPlan = t.modules
    .filter((m) => m.inPlan && m.override === 'DISABLED' && m.releaseState !== 'COMING_SOON')
    .map((m) => m.key);
  const port = window.location.port ? `:${window.location.port}` : '';
  const hostname = t.domain?.hostname;
  const sharedUrl = sharedGymUrl(t.slug, hostname, t.domain?.kind);
  const hostUrl = sharedUrl ?? (hostname?.endsWith('.localhost') ? `http://${hostname}${port}` : `https://${hostname}`);
  const memberPortalUrl = hostname
    ? `${new URL('/member-app/', hostUrl).toString()}?gym=${encodeURIComponent(t.gymCode)}`
    : null;

  return (
    <>
      <PageHeader
        title={t.name}
        subtitle={
          <>
            {hostname ? (
              <a className="text-brand-700 hover:underline" href={hostUrl} target="_blank" rel="noreferrer">
                {sharedUrl ?? hostname}
              </a>
            ) : (
              'Domain pending'
            )}{' '}
            · gym code <b>{t.gymCode}</b>
          </>
        }
        actions={
          <>
            <StatusBadge status={t.lifecycle ?? t.status} />
            {role === 'SUPER_ADMIN' && t.status === 'PROVISIONING_FAILED' && (
              <Button size="sm" onClick={() => retry.mutate()} loading={retry.isPending}>
                Retry provisioning
              </Button>
            )}
            {role === 'SUPER_ADMIN' && !t.lifecycle && ['TRIAL', 'ACTIVE', 'PAST_DUE'].includes(t.status) && (
              <Button size="sm" variant="danger" onClick={() => setStatusModal('SUSPENDED')}>
                Suspend
              </Button>
            )}
            {role === 'SUPER_ADMIN' && !t.lifecycle && t.status === 'SUSPENDED' && (
              <Button size="sm" onClick={() => setStatusModal('ACTIVE')}>
                Reactivate
              </Button>
            )}
          </>
        }
      />
      {t.lifecycle && (
        <TenantOnboardingPanel
          tenant={t}
          role={role}
          onChange={() => {
            void qc.invalidateQueries({ queryKey: ['v-tenant', id] });
          }}
        />
      )}
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card title="Subscription">
          <dl className="space-y-2 text-sm">
            <Row k="Plan" v={t.planName ?? '—'} />
            <Row k="Status" v={<StatusBadge status={t.subscriptionStatus} />} />
            <Row k="Trial ends" v={formatDate(t.trialEndsAt)} />
          </dl>
          {role !== 'SUPPORT' && (
            <Field label="Change plan">
              <Select value={t.planCode ?? ''} onChange={(e) => changePlan.mutate(e.target.value)} className="mt-1">
                {plans.data?.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </Card>
        <Card
          title="Gym super admin invitation"
          actions={
            role !== 'FINANCE' && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => invite.mutate()}
                loading={invite.isPending}
                disabled={t.status.startsWith('PROVISIONING') || t.lifecycle === 'CLOSED'}
              >
                Create invite link
              </Button>
            )
          }
        >
          {issued && <IssuedInvitation key={issued.inviteUrl} invitation={issued} />}
          {invite.error && <ErrorBox error={errorMessage(invite.error)} />}
          {hostname && (
            <div className="mb-4 rounded-xl bg-stone-100 p-3 text-sm">
              {sharedUrl && (
                <p className="mb-3">
                  Gym homepage for members and staff
                  <br />
                  <a href={sharedUrl} className="break-all text-brand-700 underline">
                    {sharedUrl}
                  </a>
                </p>
              )}
              {memberPortalUrl && (
                <p className="mb-3">
                  Member portal (opens member sign-in and pre-fills this gym)
                  <br />
                  <a href={memberPortalUrl} className="break-all text-brand-700 underline">
                    {memberPortalUrl}
                  </a>
                </p>
              )}
              <div className="font-semibold">Gym admin sign-in</div>
              <div className="my-1 break-all">{hostUrl}/admin</div>
              <p className="text-xs text-stone-600">
                For a first-time owner, use Create invite link. The owner opens it to set their own password. Existing staff can use the sign-in address above.
              </p>
            </div>
          )}
          {role !== 'FINANCE' && t.lifecycle !== 'CLOSED' && (
            <OwnerContact
              tenantId={t.id}
              onSaved={() => {
                setIssued(null);
                void qc.invalidateQueries({ queryKey: ['v-tenant', id] });
              }}
            />
          )}
          <ul className="space-y-2 text-sm">
            {t.invitations.map((i) => (
              <li key={i.id} className="flex justify-between">
                <span>{i.email}</span>
                <Badge
                  color={
                    i.consumedAt
                      ? 'green'
                      : i.revokedAt
                        ? 'slate'
                        : new Date(i.expiresAt) < new Date()
                          ? 'red'
                          : 'amber'
                  }
                >
                  {i.consumedAt
                    ? 'accepted'
                    : i.revokedAt
                      ? 'replaced'
                      : new Date(i.expiresAt) < new Date()
                        ? 'expired'
                        : 'pending'}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Provisioning">
          {t.provisioning.map((p) => (
            <div key={p.step} className="text-sm">
              <div className="flex justify-between">
                <span>{p.step}</span>
                <StatusBadge status={p.status} />
              </div>
              {p.lastError && <p className="mt-1 text-xs text-red-600">{p.lastError}</p>}
              <p className="text-xs text-slate-500">
                {p.attempts} attempt(s) · {formatDateTime(p.updatedAt)}
              </p>
            </div>
          ))}
        </Card>
        <Card title="Modules" className="lg:col-span-2 xl:col-span-3">
          {setModule.error && <ErrorBox error={errorMessage(setModule.error)} />}
          {enablePlanModules.error && <ErrorBox error={errorMessage(enablePlanModules.error)} />}
          {role !== 'FINANCE' && offInPlan.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border bg-accent p-3 text-sm">
              <span>
                {offInPlan.length} modules in this gym’s plan are switched off, so its staff cannot see them.
              </span>
              <Button
                size="sm"
                loading={enablePlanModules.isPending}
                onClick={() => enablePlanModules.mutate(offInPlan)}
              >
                Turn on all plan modules
              </Button>
            </div>
          )}
          <p className="mb-3 text-xs text-slate-500">
            Plan decides by default. Override to force a module on or off for this gym – the backend enforces it.
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {t.modules.map((m) => (
              <div
                key={m.key}
                className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-medium">{m.name}</p>
                  <p className="text-xs text-slate-500">{m.inPlan ? 'in plan' : 'not in plan'}</p>
                </div>
                <div className="mt-auto flex items-center justify-between gap-2">
                  <StatusBadge status={m.effective} />
                  {role !== 'FINANCE' && m.releaseState !== 'COMING_SOON' && (
                    <Select
                      aria-label={m.name + ' access'}
                      className="w-32"
                      value={m.override ?? ''}
                      onChange={(e) =>
                        setModule.mutate({
                          moduleKey: m.key,
                          state: (e.target.value || null) as 'ENABLED' | 'DISABLED' | null,
                        })
                      }
                    >
                      <option value="">By plan</option>
                      <option value="ENABLED">Force on</option>
                      <option value="DISABLED">Force off</option>
                    </Select>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="mt-4">
        <DataResidencyPanel key={t.id} tenantId={t.id} canMove={role === 'SUPER_ADMIN' && t.status !== 'ARCHIVED'} />
      </div>

      <Modal
        open={!!statusModal}
        onClose={() => setStatusModal(null)}
        title={statusModal === 'SUSPENDED' ? 'Suspend gym' : 'Reactivate gym'}
      >
        <p className="mb-3 text-sm text-slate-600">
          {statusModal === 'SUSPENDED'
            ? 'Staff will have read-only access and members cannot check in.'
            : 'The gym will regain full access.'}
        </p>
        <Field label="Reason (saved in the audit log)">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {setStatus.error && <ErrorBox error={errorMessage(setStatus.error)} />}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setStatusModal(null)}>
            Cancel
          </Button>
          <Button
            variant={statusModal === 'SUSPENDED' ? 'danger' : 'primary'}
            disabled={reason.trim().length < 3}
            loading={setStatus.isPending}
            onClick={() => setStatus.mutate()}
          >
            Confirm
          </Button>
        </div>
      </Modal>
    </>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-slate-500">{k}</dt>
      <dd className="text-right font-medium">{v}</dd>
    </div>
  );
}

export function AuditPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['v-audit'],
    queryFn: () => api.get<AuditLog[]>('/vendor/audit-logs', { limit: 100 }),
  });
  return (
    <>
      <PageHeader title="Audit log" subtitle="Append-only record of sensitive actions across the platform." />
      <Card>
        {isLoading ? (
          <Loading />
        ) : (
          <Table head={['When', 'Action', 'Actor', 'Entity', 'Gym']} empty={!data?.length}>
            {data?.map((a) => (
              <tr key={a.id}>
                <Td className="whitespace-nowrap text-slate-500">{formatDateTime(a.createdAt)}</Td>
                <Td>
                  <code className="text-xs">{a.action}</code>
                </Td>
                <Td>{a.actorType.toLowerCase()}</Td>
                <Td className="text-xs text-slate-500">{a.entityType ?? '—'}</Td>
                <Td className="font-mono text-xs text-slate-400">{a.tenantId?.slice(0, 8) ?? '—'}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
