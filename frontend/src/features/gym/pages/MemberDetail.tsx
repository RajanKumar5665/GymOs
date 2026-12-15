import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import {
  formatINR,
  type AttendanceRecord,
  type CheckInResult,
  type Invoice,
  type Measurement,
  type Member,
  type Membership,
} from '@gymos/shared';
import { api, errorMessage, request } from '../../../lib/api';
import { formatDate, formatDateTime, todayISO } from '../../../lib/format';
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
  StatusBadge,
  Table,
  Tabs,
  Td,
} from '../../../components/ui';
import { Can, useGym } from '../GymApp';
import { SellMembershipModal } from '../components';
import { MemberCoaching } from './Coaching';
import { InvoiceWhatsAppPreference } from './InvoiceWhatsApp';

type DetailTab = 'memberships' | 'invoices' | 'attendance' | 'progress' | 'workouts' | 'diet' | 'training';
const coachingTabs = [
  { value: 'workouts', label: 'Workouts', kind: 'WORKOUT' },
  { value: 'diet', label: 'Nutrition', kind: 'DIET' },
  { value: 'training', label: 'Training', kind: 'TRAINING' },
] as const;

export function MemberDetailPage() {
  const { id } = useParams() as { id: string };
  const [params, setParams] = useSearchParams();
  const { has, can } = useGym();
  const qc = useQueryClient();
  const [tab, setTab] = useState<DetailTab>('memberships');
  const activeCoaching = coachingTabs.filter((item) => can('coaching.manage') && has(item.value));
  const coaching = activeCoaching.find((item) => item.value === tab);
  const [freezeFor, setFreezeFor] = useState<Membership | null>(null);
  const [checkIn, setCheckIn] = useState<CheckInResult | null>(null);
  const selling = params.get('sell') === '1';
  const setSelling = (v: boolean) => setParams(v ? { sell: '1' } : {}, { replace: true });

  const member = useQuery({ queryKey: ['member', id], queryFn: () => api.get<Member>(`/gym/members/${id}`) });
  const memberships = useQuery({
    queryKey: ['memberships', id],
    queryFn: () => api.get<Membership[]>(`/gym/members/${id}/memberships`),
  });

  const manualCheckIn = useMutation({
    mutationFn: () => api.post<CheckInResult>('/gym/attendance/manual', { memberId: id }),
    onSuccess: (r) => {
      setCheckIn(r);
      qc.invalidateQueries({ queryKey: ['attendance'] });
      qc.invalidateQueries({ queryKey: ['member', id] });
    },
  });
  const action = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post(path, body),
    onSuccess: () => qc.invalidateQueries(),
  });

  if (member.isLoading) return <Loading />;
  if (member.error) return <ErrorBox error={errorMessage(member.error)} />;
  const m = member.data!;

  return (
    <>
      <PageHeader
        title={m.fullName}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {m.memberCode} · {m.phone} {m.email && `· ${m.email}`} <StatusBadge status={m.status} />
            {m.hasApp && <Badge color="blue">app</Badge>}
          </span>
        }
        actions={
          <>
            {m.status === 'PENDING_APPROVAL' && (
              <Button onClick={() => action.mutate({ path: `/gym/members/${id}/activate` })}>Approve</Button>
            )}
            {has('attendance') && m.status === 'ACTIVE' && (
              <Can permission="attendance.write">
                <Button variant="secondary" onClick={() => manualCheckIn.mutate()} loading={manualCheckIn.isPending}>
                  Check in
                </Button>
              </Can>
            )}
            {m.status === 'ACTIVE' && (
              <Can permission="memberships.write">
                <Button onClick={() => setSelling(true)}>Sell / renew</Button>
              </Can>
            )}
          </>
        }
      />
      {action.error && <ErrorBox error={errorMessage(action.error)} />}
      {checkIn && (
        <div
          className={`mb-4 rounded-lg px-4 py-3 text-sm ${checkIn.outcome.startsWith('DENIED') ? 'bg-red-50 text-red-700' : checkIn.outcome === 'ALLOWED' ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-800'}`}
        >
          {checkIn.message}
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <p className="text-xs text-slate-500">Current plan</p>
          <p className="font-semibold">{m.currentMembership?.planName ?? 'None'}</p>
          {m.currentMembership && <StatusBadge status={m.currentMembership.status} />}
        </Card>
        <Card>
          <p className="text-xs text-slate-500">Ends</p>
          <p className="font-semibold">{formatDate(m.currentMembership?.endDate)}</p>
        </Card>
        <Card>
          <p className="text-xs text-slate-500">Due</p>
          <p className={`font-semibold ${m.duePaise ? 'text-amber-700' : ''}`}>{formatINR(m.duePaise)}</p>
        </Card>
        <Card>
          <p className="text-xs text-slate-500">Last visit</p>
          <p className="font-semibold">{formatDateTime(m.lastCheckInAt)}</p>
        </Card>
      </div>

      <InvoiceWhatsAppPreference memberId={id} editable={can('members.write')} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'memberships', label: 'Memberships' },
          { value: 'invoices', label: 'Invoices' },
          { value: 'attendance', label: 'Attendance' },
          { value: 'progress', label: 'Progress' },
          ...activeCoaching,
        ]}
      />

      {tab === 'memberships' && (
        <Card>
          <Table head={['Plan', 'Period', 'Status', 'Frozen', '']} empty={!memberships.data?.length}>
            {memberships.data?.map((ms) => (
              <tr key={ms.id}>
                <Td className="font-medium">{ms.planName}</Td>
                <Td>
                  {formatDate(ms.startDate)} → {formatDate(ms.endDate)}
                </Td>
                <Td>
                  <StatusBadge status={ms.status} />
                </Td>
                <Td className="text-slate-500">{ms.frozenDays ? `${ms.frozenDays} day(s)` : '—'}</Td>
                <Td className="text-right">
                  <Can permission="memberships.write">
                    {['ACTIVE', 'UPCOMING'].includes(ms.status) && (
                      <Button size="sm" variant="ghost" onClick={() => setFreezeFor(ms)}>
                        Freeze
                      </Button>
                    )}
                    {ms.status === 'FROZEN' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => action.mutate({ path: `/gym/memberships/${ms.id}/unfreeze` })}
                      >
                        Unfreeze
                      </Button>
                    )}
                    {!['CANCELLED', 'EXPIRED'].includes(ms.status) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600"
                        onClick={() => {
                          const reason = window.prompt('Why is this membership being cancelled?');
                          if (reason && reason.trim().length >= 3)
                            action.mutate({ path: `/gym/memberships/${ms.id}/cancel`, body: { reason } });
                        }}
                      >
                        Cancel
                      </Button>
                    )}
                  </Can>
                  {ms.invoiceId && (
                    <Link to={`/invoices/${ms.invoiceId}`} className="ml-2 text-xs text-brand-700 hover:underline">
                      invoice
                    </Link>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {tab === 'invoices' && <MemberInvoices memberId={id} />}
      {tab === 'attendance' && <MemberAttendance memberId={id} />}
      {tab === 'progress' && <MemberProgress memberId={id} />}
      {coaching && <MemberCoaching key={id + coaching.kind} memberId={id} kind={coaching.kind} />}

      <SellMembershipModal memberId={id} open={selling} onClose={() => setSelling(false)} />
      {freezeFor && <FreezeModal membership={freezeFor} onClose={() => setFreezeFor(null)} />}
    </>
  );
}

function MemberInvoices({ memberId }: { memberId: string }) {
  const { data } = useQuery({
    queryKey: ['invoices', 'member', memberId],
    queryFn: () => api.get<Invoice[]>('/gym/invoices', { memberId, limit: 100 }),
  });
  return (
    <Card>
      <Table head={['Invoice', 'Date', 'Total', 'Paid', 'Status']} empty={!data?.length}>
        {data?.map((i) => (
          <tr key={i.id}>
            <Td>
              <Link to={`/invoices/${i.id}`} className="font-mono text-brand-700 hover:underline">
                {i.invoiceNumber}
              </Link>
            </Td>
            <Td>{formatDate(i.invoiceDate)}</Td>
            <Td>{formatINR(i.totalPaise)}</Td>
            <Td>{formatINR(i.paidPaise)}</Td>
            <Td>
              <StatusBadge status={i.status} />
            </Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function MemberAttendance({ memberId }: { memberId: string }) {
  const { data } = useQuery({
    queryKey: ['attendance', 'member', memberId],
    queryFn: () => request<AttendanceRecord[]>('/gym/attendance', { query: { memberId, limit: 50 } }),
  });
  return (
    <Card>
      <Table head={['When', 'Method', 'Result']} empty={!data?.data.length}>
        {data?.data.map((a) => (
          <tr key={a.id}>
            <Td>{formatDateTime(a.checkedInAt)}</Td>
            <Td className="text-xs text-slate-500">{a.method.replace('_', ' ').toLowerCase()}</Td>
            <Td>
              <StatusBadge status={a.outcome} />
            </Td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function MemberProgress({ memberId }: { memberId: string }) {
  const { has } = useGym();
  const { data } = useQuery({
    queryKey: ['progress', memberId],
    queryFn: () => api.get<Measurement[]>(`/gym/members/${memberId}/measurements`),
    enabled: has('progress'),
  });
  if (!has('progress')) return <Card>Progress tracking is not enabled for this gym.</Card>;
  return (
    <Card>
      <Table head={['Date', 'Weight', 'Height', 'Body fat', 'BMI']} empty={!data?.length}>
        {data?.map((x) => (
          <tr key={x.id}>
            <Td>{formatDate(x.measuredOn)}</Td>
            <Td>{x.weightKg ?? '—'} kg</Td>
            <Td>{x.heightCm ?? '—'} cm</Td>
            <Td>{x.bodyFatPercent ?? '—'}%</Td>
            <Td>{x.bmi ?? '—'}</Td>
          </tr>
        ))}
      </Table>
      <p className="mt-2 text-xs text-slate-500">Members log measurements from the member web app.</p>
    </Card>
  );
}

function FreezeModal({ membership, onClose }: { membership: Membership; onClose: () => void }) {
  const qc = useQueryClient();
  const [startDate, setStartDate] = useState(todayISO());
  const [days, setDays] = useState('7');
  const [reason, setReason] = useState('');
  const freeze = useMutation({
    mutationFn: () =>
      api.post(`/gym/memberships/${membership.id}/freeze`, {
        startDate,
        days: Number(days),
        ...(reason ? { reason } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries();
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title={`Freeze ${membership.planName}`}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="From">
            <Input type="date" min={todayISO()} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="Days">
            <Input type="number" min="1" value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
        </div>
        <Field label="Reason (optional)">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Travel, injury…" />
        </Field>
        <p className="text-xs text-slate-500">
          The end date moves out by the frozen days. Check-in is blocked while frozen. Plan limits apply.
        </p>
        {freeze.error && <ErrorBox error={errorMessage(freeze.error)} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => freeze.mutate()} loading={freeze.isPending}>
            Freeze
          </Button>
        </div>
      </div>
    </Modal>
  );
}
