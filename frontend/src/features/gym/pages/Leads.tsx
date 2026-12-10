import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { LEAD_ACTIVITY_TYPES, LEAD_SOURCES, type Lead, type LeadActivity } from '@gymos/shared';
import { api, errorMessage, newIdempotencyKey } from '../../../lib/api';
import { formatDateTime, titleCase } from '../../../lib/format';
import {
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
  Textarea,
} from '../../../components/ui';
import { Can } from '../GymApp';

const PIPELINE = ['NEW', 'CONTACTED', 'TRIAL', 'WON', 'LOST'] as const;

export function LeadsPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const dueOnly = params.get('due') === '1';
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['leads', status, dueOnly],
    queryFn: () => api.get<Lead[]>('/gym/leads', { status, dueOnly, limit: 100 }),
  });

  return (
    <>
      <PageHeader
        title="Leads"
        subtitle="Every enquiry, tracked until they join – or you know why they didn't."
        actions={
          <Can permission="leads.write">
            <Button onClick={() => setAdding(true)}>+ New enquiry</Button>
          </Can>
        }
      />
      <div className="mb-3 flex flex-wrap gap-1">
        {['', ...PIPELINE].map((s) => (
          <button
            key={s}
            onClick={() => setParams(s ? { status: s } : {})}
            className={`rounded-full px-3 py-1 text-xs font-medium ${status === s && !dueOnly ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
          >
            {s ? titleCase(s) : 'All'}
          </button>
        ))}
        <button
          onClick={() => setParams({ due: '1' })}
          className={`rounded-full px-3 py-1 text-xs font-medium ${dueOnly ? 'bg-red-600 text-white' : 'bg-red-50 text-red-700'}`}
        >
          Follow-ups due
        </button>
      </div>
      <Card>
        {isLoading ? (
          <Loading />
        ) : (
          <Table head={['Name', 'Phone', 'Source', 'Interest', 'Status', 'Follow up']} empty={!data?.length}>
            {data?.map((l) => (
              <tr key={l.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(l.id)}>
                <Td className="font-medium">{l.fullName}</Td>
                <Td>{l.phone}</Td>
                <Td>{titleCase(l.source)}</Td>
                <Td className="max-w-xs truncate text-slate-500">{l.interest ?? '—'}</Td>
                <Td>
                  <StatusBadge status={l.status} />
                </Td>
                <Td
                  className={
                    l.nextFollowUpAt && new Date(l.nextFollowUpAt) < new Date()
                      ? 'font-medium text-red-600'
                      : 'text-slate-500'
                  }
                >
                  {formatDateTime(l.nextFollowUpAt)}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {adding && <NewLeadModal onClose={() => setAdding(false)} />}
      {openId && <LeadDrawer id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function NewLeadModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ fullName: '', phone: '', source: 'WALK_IN', interest: '', followUp: '' });
  const create = useMutation({
    mutationFn: () =>
      api.post('/gym/leads', {
        fullName: f.fullName,
        phone: f.phone,
        source: f.source,
        ...(f.interest ? { interest: f.interest } : {}),
        ...(f.followUp ? { nextFollowUpAt: new Date(f.followUp).toISOString() } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      onClose();
    },
  });
  return (
    <Modal open onClose={onClose} title="New enquiry">
      <div className="space-y-3">
        <Field label="Name">
          <Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} autoFocus />
        </Field>
        <Field label="Mobile">
          <Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" />
        </Field>
        <Field label="Source">
          <Select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>
                {titleCase(s)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Interested in">
          <Input
            value={f.interest}
            onChange={(e) => setF({ ...f, interest: e.target.value })}
            placeholder="Weight loss, morning batch, PT…"
          />
        </Field>
        <Field label="Follow up on">
          <Input type="datetime-local" value={f.followUp} onChange={(e) => setF({ ...f, followUp: e.target.value })} />
        </Field>
        {create.error && <ErrorBox error={errorMessage(create.error)} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => create.mutate()} loading={create.isPending}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function LeadDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { data } = useQuery({
    queryKey: ['lead', id],
    queryFn: () => api.get<{ lead: Lead; activities: LeadActivity[] }>(`/gym/leads/${id}`),
  });
  const [note, setNote] = useState('');
  const [type, setType] = useState<(typeof LEAD_ACTIVITY_TYPES)[number]>('CALL');
  const [followUp, setFollowUp] = useState('');
  const [convertKey] = useState(newIdempotencyKey);
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['lead', id] });
    qc.invalidateQueries({ queryKey: ['leads'] });
  };
  const addActivity = useMutation({
    mutationFn: () => api.post(`/gym/leads/${id}/activities`, { type, body: note }),
    onSuccess: () => (setNote(''), invalidate()),
  });
  const update = useMutation({
    mutationFn: (body: object) => api.patch(`/gym/leads/${id}`, body),
    onSuccess: invalidate,
  });
  const convert = useMutation({
    mutationFn: () => api.post<{ memberId: string }>(`/gym/leads/${id}/convert`, {}, { 'Idempotency-Key': convertKey }),
    onSuccess: (r) => {
      invalidate();
      nav(`/members/${r.memberId}?sell=1`);
    },
  });
  if (!data) return null;
  const { lead, activities } = data;
  const open = !['WON', 'LOST'].includes(lead.status);

  return (
    <Modal open onClose={onClose} title={lead.fullName} wide>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={lead.status} /> <span className="text-slate-500">{lead.phone}</span>
        <a
          href={`https://wa.me/${lead.phone.replace('+', '')}`}
          target="_blank"
          rel="noreferrer"
          className="text-brand-700 underline"
        >
          WhatsApp
        </a>
        <a href={`tel:${lead.phone}`} className="text-brand-700 underline">
          Call
        </a>
      </div>
      {lead.interest && <p className="mb-3 rounded bg-slate-50 p-2 text-sm">{lead.interest}</p>}
      {lead.lostReason && <p className="mb-3 text-sm text-red-600">Lost: {lead.lostReason}</p>}

      {open && (
        <Can permission="leads.write">
          <div className="mb-4 flex flex-wrap gap-2">
            {(['CONTACTED', 'TRIAL'] as const)
              .filter((s) => s !== lead.status)
              .map((s) => (
                <Button key={s} size="sm" variant="secondary" onClick={() => update.mutate({ status: s })}>
                  Mark {titleCase(s)}
                </Button>
              ))}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const reason = window.prompt('Why was this lead lost? (price, distance, joined elsewhere…)');
                if (reason) update.mutate({ status: 'LOST', lostReason: reason });
              }}
            >
              Mark lost
            </Button>
            <Button size="sm" onClick={() => convert.mutate()} loading={convert.isPending}>
              Convert to member →
            </Button>
          </div>
          <div className="mb-4 flex items-end gap-2">
            <Field label="Next follow-up">
              <Input type="datetime-local" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
            </Field>
            <Button
              size="sm"
              variant="secondary"
              disabled={!followUp}
              onClick={() => update.mutate({ nextFollowUpAt: new Date(followUp).toISOString() })}
            >
              Set
            </Button>
          </div>
          <div className="mb-4 space-y-2">
            <div className="flex gap-2">
              <Select value={type} onChange={(e) => setType(e.target.value as typeof type)} className="w-32">
                {LEAD_ACTIVITY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {titleCase(t)}
                  </option>
                ))}
              </Select>
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What happened?"
                className="min-h-10"
              />
            </div>
            <Button
              size="sm"
              disabled={!note.trim()}
              onClick={() => addActivity.mutate()}
              loading={addActivity.isPending}
            >
              Log activity
            </Button>
          </div>
        </Can>
      )}
      {(update.error || convert.error) && <ErrorBox error={errorMessage(update.error ?? convert.error)} />}
      <h3 className="mb-2 text-xs font-medium uppercase text-slate-500">Timeline</h3>
      <ul className="space-y-2">
        {activities.map((a) => (
          <li key={a.id} className="rounded-lg border border-slate-100 p-2 text-sm">
            <p className="text-xs text-slate-500">
              {titleCase(a.type)} · {formatDateTime(a.createdAt)} {a.createdByName && `· ${a.createdByName}`}
            </p>
            {a.body && <p>{a.body}</p>}
          </li>
        ))}
        <li className="text-xs text-slate-400">Created {formatDateTime(lead.createdAt)}</li>
      </ul>
    </Modal>
  );
}
