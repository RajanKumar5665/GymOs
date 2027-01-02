import { gymPath } from '../../../lib/gym-path';
﻿import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import type { AttendanceRecord, Branch, CheckInResult, Kiosk, MemberSummary } from '@gymos/shared';
import { api, errorMessage, request } from '../../../lib/api';
import { formatDateTime, formatTime, todayISO } from '../../../lib/format';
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
import { Can, useGym } from '../GymApp';
import { AttendanceEvidence, AttendanceLocations } from './AttendanceLocation';

export function AttendancePage() {
  const [date, setDate] = useState(todayISO());
  const [evidence, setEvidence] = useState<AttendanceRecord>();
  const { can } = useGym();
  const list = useQuery({
    queryKey: ['attendance', date],
    queryFn: () => request<AttendanceRecord[]>('/gym/attendance', { query: { date, limit: 100 } }),
    refetchInterval: date === todayISO() ? 15_000 : false,
  });
  const rows = list.data?.data ?? [];
  const allowed = rows.filter((r) => r.outcome.startsWith('ALLOWED')).length;

  return (
    <>
      <PageHeader
        title="Attendance"
        subtitle={`${allowed} check-in(s) · ${rows.length - allowed} denied`}
        actions={<Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />}
      />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="min-w-0 space-y-4 xl:col-span-2">
          <Card title="Gym visits">
            {list.error ? (
              <ErrorBox error={list.error} />
            ) : list.isLoading ? (
              <Loading />
            ) : (
              <Table head={['Check-in', 'Check-out', 'Member', 'Method', 'Result']} empty={!rows.length}>
                {rows.map((a) => (
                  <tr key={a.id}>
                    <Td className="text-slate-500">{formatTime(a.checkedInAt)}</Td>
                    <Td className="text-slate-500">{formatTime(a.checkedOutAt)}</Td>
                    <Td>
                      <Link to={`/members/${a.memberId}`} className="font-medium hover:underline">
                        {a.memberName}
                      </Link>
                      <span className="ml-1 text-xs text-slate-400">{a.memberCode}</span>
                    </Td>
                    <Td className="text-xs text-slate-500">
                      {a.method === 'GPS_SELFIE' ? 'Location + selfie' : a.method.replace('_', ' ').toLowerCase()}
                    </Td>
                    <Td>
                      <StatusBadge status={a.outcome} />
                      {a.method === 'GPS_SELFIE' && a.outcome.startsWith('ALLOWED') && can('attendance.manage') && (
                        <Button className="ml-1" size="sm" variant="ghost" onClick={() => setEvidence(a)}>
                          View evidence
                        </Button>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          {can('branches.manage') && <AttendanceLocations />}
          <Can permission="attendance.write">
            <ManualCheckIn />
          </Can>
          {can('attendance.manage') && <Kiosks />}
        </div>
      </div>
      {evidence && (
        <AttendanceEvidence
          attendance={rows.find((row) => row.id === evidence.id) ?? evidence}
          onClose={() => setEvidence(undefined)}
        />
      )}
    </>
  );
}

function ManualCheckIn() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [result, setResult] = useState<CheckInResult | null>(null);
  const search = useQuery({
    queryKey: ['member-search', q],
    queryFn: () => api.get<MemberSummary[]>('/gym/members', { q, limit: 6 }),
    enabled: q.trim().length >= 2,
  });
  const checkIn = useMutation({
    mutationFn: (memberId: string) => api.post<CheckInResult>('/gym/attendance/manual', { memberId }),
    onSuccess: (r) => {
      setResult(r);
      setQ('');
      qc.invalidateQueries({ queryKey: ['attendance'] });
    },
  });
  return (
    <Card title="Front-desk check-in">
      <Input placeholder="Search member name / phone" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-2 divide-y divide-slate-100">
        {search.data?.map((m) => (
          <li key={m.id} className="flex items-center justify-between py-2 text-sm">
            <span>
              {m.fullName} <span className="text-xs text-slate-400">{m.phone}</span>
            </span>
            <Button
              size="sm"
              onClick={() => checkIn.mutate(m.id)}
              loading={checkIn.isPending && checkIn.variables === m.id}
            >
              Check in
            </Button>
          </li>
        ))}
      </ul>
      {checkIn.error && <ErrorBox error={errorMessage(checkIn.error)} />}
      {result && (
        <p
          className={`mt-2 rounded-lg px-3 py-2 text-sm ${result.outcome.startsWith('DENIED') ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}
        >
          <b>{result.memberName}</b>: {result.message}
        </p>
      )}
    </Card>
  );
}

function Kiosks() {
  const qc = useQueryClient();
  const kiosks = useQuery({ queryKey: ['kiosks'], queryFn: () => api.get<Kiosk[]>('/gym/kiosks') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api.get<Branch[]>('/gym/branches') });
  const [name, setName] = useState('Entrance');
  const [branchId, setBranchId] = useState('');
  const create = useMutation({
    mutationFn: () => api.post('/gym/kiosks', { name, branchId: branchId || branches.data?.[0]?.id }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['kiosks'] }),
  });
  const repair = useMutation({
    mutationFn: (id: string) => api.post(`/gym/kiosks/${id}/pairing-code`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['kiosks'] }),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/gym/kiosks/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['kiosks'] }),
  });

  return (
    <Card title="Kiosk screens">
      <p className="mb-3 text-xs text-slate-500">
        Open <b>{window.location.host}{gymPath}/kiosk</b> on a tablet/TV at the entrance and enter the pairing code. Members scan
        its QR (changes every 30 s) with the GymOS app.
      </p>
      <ul className="mb-3 space-y-2">
        {kiosks.data?.map((k) => (
          <li key={k.id} className="rounded-lg border border-slate-200 p-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-medium">{k.name}</span>
              <StatusBadge status={k.paired ? 'ACTIVE' : 'PENDING_APPROVAL'} />
            </div>
            {k.pairingCode && <p className="mt-1 font-mono text-lg tracking-widest text-brand-700">{k.pairingCode}</p>}
            <p className="text-xs text-slate-500">Last seen {formatDateTime(k.lastSeenAt)}</p>
            <div className="mt-1 flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => repair.mutate(k.id)}>
                New code
              </Button>
              <Button size="sm" variant="ghost" className="text-red-600" onClick={() => revoke.mutate(k.id)}>
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="space-y-2">
        <Field label="Kiosk name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {(branches.data?.length ?? 0) > 1 && (
          <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
        {create.error && <ErrorBox error={errorMessage(create.error)} />}
        <Button size="sm" onClick={() => create.mutate()} loading={create.isPending}>
          + Add kiosk
        </Button>
      </div>
    </Card>
  );
}
