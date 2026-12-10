import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../../lib/api';
import { formatDateTime, titleCase } from '../../../lib/format';
import {
  Button,
  Card,
  ErrorBox,
  Field,
  Input,
  Loading,
  PageHeader,
  Select,
  StatusBadge,
  Table,
  Td,
} from '../../../components/ui';
import { useGym } from '../GymApp';

interface Settings {
  memberAutoApprove: boolean;
  checkinCooldownMin: number;
  blockCheckinOnDues: boolean;
  renewalStartPolicy: 'CONTINUE' | 'TODAY';
  defaultDueDays: number;
  maxDiscountBpWithoutApproval: number;
  brandColor: string;
  memberCodePrefix: string;
}

interface Rule {
  id: string;
  trigger: string;
  params: Record<string, number>;
  channel: string;
  isEnabled: boolean;
}

export function SettingsPage() {
  const { has, me } = useGym();
  return (
    <>
      <PageHeader title="Settings" subtitle={`Gym code for the member app: ${me.tenant!.gymCode}`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <GymSettings />
        {has('automations') && <Automations />}
      </div>
    </>
  );
}

function GymSettings() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Settings>('/gym/settings') });
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => setS(data ?? null), [data]);
  const save = useMutation({
    mutationFn: () => api.put<Settings>('/gym/settings', s),
    onSuccess: (d) => qc.setQueryData(['settings'], d),
  });
  if (!s) return <Loading />;
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setS({ ...s, [k]: Number(e.target.value) });

  return (
    <Card title="Gym rules">
      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={s.memberAutoApprove}
            onChange={(e) => setS({ ...s, memberAutoApprove: e.target.checked })}
          />
          Auto-approve members who join from the app
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={s.blockCheckinOnDues}
            onChange={(e) => setS({ ...s, blockCheckinOnDues: e.target.checked })}
          />
          Block check-in when the member has pending dues
        </label>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Check-in cooldown (minutes)" hint="Repeat scans inside this window are ignored">
            <Input type="number" value={s.checkinCooldownMin} onChange={num('checkinCooldownMin')} />
          </Field>
          <Field label="Default days to pay dues">
            <Input type="number" value={s.defaultDueDays} onChange={num('defaultDueDays')} />
          </Field>
          <Field label="Max discount without manager (%)">
            <Input
              type="number"
              value={s.maxDiscountBpWithoutApproval / 100}
              onChange={(e) => setS({ ...s, maxDiscountBpWithoutApproval: Math.round(Number(e.target.value) * 100) })}
            />
          </Field>
          <Field label="Renewals start">
            <Select
              value={s.renewalStartPolicy}
              onChange={(e) => setS({ ...s, renewalStartPolicy: e.target.value as Settings['renewalStartPolicy'] })}
            >
              <option value="CONTINUE">After current plan ends</option>
              <option value="TODAY">Today</option>
            </Select>
          </Field>
          <Field label="Member code prefix">
            <Input
              value={s.memberCodePrefix}
              maxLength={4}
              onChange={(e) => setS({ ...s, memberCodePrefix: e.target.value.toUpperCase() })}
            />
          </Field>
          <Field label="Brand colour">
            <Input
              type="color"
              value={s.brandColor}
              onChange={(e) => setS({ ...s, brandColor: e.target.value })}
              className="h-10 p-1"
            />
          </Field>
        </div>
        {save.error && <ErrorBox error={errorMessage(save.error)} />}
        <Button onClick={() => save.mutate()} loading={save.isPending}>
          {save.isSuccess ? 'Saved ✓' : 'Save'}
        </Button>
      </div>
    </Card>
  );
}

const LABELS: Record<string, string> = {
  MEMBERSHIP_EXPIRING: 'Membership expiring (N days, 3 days, last day)',
  DUE_PENDING: 'Payment due reminder',
  BIRTHDAY: 'Birthday wishes',
  ABSENT_DAYS: 'Missed you – absent N days',
  WELCOME: 'Welcome message for new members',
};

function Automations() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['automations'],
    queryFn: () =>
      api.get<{
        rules: Rule[];
        recentMessages: {
          id: string;
          channel: string;
          templateKey: string;
          recipient: string;
          status: string;
          createdAt: string;
        }[];
      }>('/gym/automations'),
  });
  const update = useMutation({
    mutationFn: (r: Rule) =>
      api.put(`/gym/automations/${r.id}`, { isEnabled: r.isEnabled, channel: r.channel, params: r.params }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['automations'] }),
  });
  if (!data) return <Loading />;
  return (
    <Card title="Automated messages">
      <p className="mb-3 text-xs text-slate-500">
        Sent daily at 9 AM. Each message is sent at most once (duplicates are blocked).
      </p>
      <ul className="space-y-2">
        {data.rules.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 text-sm"
          >
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={r.isEnabled}
                onChange={(e) => update.mutate({ ...r, isEnabled: e.target.checked })}
              />
              {LABELS[r.trigger] ?? titleCase(r.trigger)}
            </label>
            <div className="flex items-center gap-2">
              {'daysBefore' in r.params && (
                <Input
                  type="number"
                  className="w-16 py-1"
                  value={r.params.daysBefore}
                  onChange={(e) => update.mutate({ ...r, params: { ...r.params, daysBefore: Number(e.target.value) } })}
                />
              )}
              {'days' in r.params && (
                <Input
                  type="number"
                  className="w-16 py-1"
                  value={r.params.days}
                  onChange={(e) => update.mutate({ ...r, params: { ...r.params, days: Number(e.target.value) } })}
                />
              )}
              <Select
                className="w-32 py-1 text-xs"
                value={r.channel}
                onChange={(e) => update.mutate({ ...r, channel: e.target.value })}
              >
                {['WHATSAPP', 'SMS', 'EMAIL', 'PUSH'].map((c) => (
                  <option key={c} value={c}>
                    {titleCase(c)}
                  </option>
                ))}
              </Select>
            </div>
          </li>
        ))}
      </ul>
      <h3 className="mb-2 mt-5 text-xs font-medium uppercase text-slate-500">Recent messages</h3>
      <Table head={['When', 'Template', 'To', 'Status']} empty={!data.recentMessages.length}>
        {data.recentMessages.slice(0, 15).map((m) => (
          <tr key={m.id}>
            <Td className="text-xs text-slate-500">{formatDateTime(m.createdAt)}</Td>
            <Td className="text-xs">{m.templateKey.replace(/_/g, ' ')}</Td>
            <Td className="text-xs">{m.recipient.replace(/^(\+91)\d{6}/, '$1******')}</Td>
            <Td>
              <StatusBadge status={m.status === 'SENT' ? 'ACTIVE' : m.status} />
            </Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}
