import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { GENDERS, MemberCreateInput, formatINR, type MemberSummary } from '@gymos/shared';
import type { z } from 'zod';
import { request, errorMessage, api, ApiError } from '../../../lib/api';
import { formatDate, formatDateTime, titleCase } from '../../../lib/format';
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
} from '../../../components/ui';
import { Can, useGym } from '../GymApp';
import { LuDownload, LuUpload, LuUserRoundPlus } from 'react-icons/lu';
import { MemberPicker, type PickedMember } from '../MemberPicker';
import { downloadMemberTemplate, exportMembers, parseMemberCsv } from './memberCsv';

const FILTERS = [
  ['', 'All'],
  ['ACTIVE', 'Active'],
  ['EXPIRING', 'Expiring ≤7d'],
  ['EXPIRED', 'Expired'],
  ['NONE', 'No plan'],
] as const;

export function MembersPage() {
  const { has, can } = useGym();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const membership = params.get('membership') ?? '';
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const download = useMutation({
    mutationFn: () => exportMembers({ q, membership }),
  });

  const list = useInfiniteQuery({
    queryKey: ['members', q, membership],
    queryFn: ({ pageParam }) =>
      request<MemberSummary[]>('/gym/members', {
        query: { q, membership, cursor: pageParam, limit: 50 },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta?.nextCursor ?? undefined,
  });
  const rows = list.data?.pages.flatMap((p) => p.data) ?? [];
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Members"
        actions={
          <>
            {has('data_io') && can('data.export') && (
              <Can permission="members.read">
                <Button variant="secondary" loading={download.isPending} onClick={() => download.mutate()}>
                  <LuDownload aria-hidden /> Export CSV
                </Button>
              </Can>
            )}
            <Can permission="members.write">
              {has('data_io') && can('data.import') && (
                <Button variant="secondary" onClick={() => setImporting(true)}>
                  <LuUpload aria-hidden /> Import CSV
                </Button>
              )}
              <Button onClick={() => setAdding(true)}>
                <LuUserRoundPlus aria-hidden /> Add member
              </Button>
            </Can>
          </>
        }
      />
      <Card>
        {download.error && <ErrorBox error={download.error} />}
        {list.error && <ErrorBox error={list.error} />}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Input
            placeholder="Search name, phone or member code"
            defaultValue={q}
            onChange={(e) => set('q', e.target.value)}
            className="max-w-xs"
          />
          <div className="flex flex-wrap gap-1">
            {FILTERS.map(([v, label]) => (
              <button
                key={v}
                onClick={() => set('membership', v)}
                className={`rounded-full px-3 py-1 text-xs font-medium ${membership === v ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {list.isLoading ? (
          <Loading />
        ) : (
          <Table head={['Member', 'Phone', 'Plan', 'Ends', 'Due', 'Last visit']} empty={rows.length === 0}>
            {rows.map((m) => (
              <tr key={m.id} className="hover:bg-slate-50">
                <Td>
                  <Link
                    to={`/members/${m.id}`}
                    className="font-medium text-slate-900 hover:text-brand-700 hover:underline"
                  >
                    {m.fullName}
                  </Link>
                  <p className="text-xs text-slate-500">
                    {m.memberCode} {m.status !== 'ACTIVE' && <StatusBadge status={m.status} />}
                  </p>
                </Td>
                <Td className="text-slate-600">{m.phone}</Td>
                <Td>
                  {m.currentMembership ? (
                    <span>
                      {m.currentMembership.planName} <StatusBadge status={m.currentMembership.status} />
                    </span>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </Td>
                <Td>{formatDate(m.currentMembership?.endDate)}</Td>
                <Td className={m.duePaise ? 'font-medium text-amber-700' : 'text-slate-400'}>
                  {m.duePaise ? formatINR(m.duePaise) : '—'}
                </Td>
                <Td className="text-slate-500">{formatDateTime(m.lastCheckInAt)}</Td>
              </tr>
            ))}
          </Table>
        )}
        {list.hasNextPage && (
          <div className="mt-3 text-center">
            <Button variant="secondary" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
              Load more
            </Button>
          </div>
        )}
      </Card>
      <AddMemberModal open={adding} onClose={() => setAdding(false)} />
      {importing && <ImportMemberModal onClose={() => setImporting(false)} />}
    </>
  );
}

interface ImportResult {
  imported: number;
  memberships: number;
  openingDuePaise: number;
}

function ImportMemberModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [preview, setPreview] = useState<ReturnType<typeof parseMemberCsv>>();
  const [fileError, setFileError] = useState('');
  const [result, setResult] = useState<ImportResult>();
  const [branch, setBranch] = useState('');
  const branches = useQuery({
    queryKey: ['branches'],
    queryFn: () => api.get<{ id: string; name: string }[]>('/admin/branches'),
  });
  const upload = useMutation({
    mutationFn: (data: ReturnType<typeof parseMemberCsv>) =>
      api.post<ImportResult>('/admin/members/import', {
        ...data,
        homeBranchId: branch || undefined,
      }),
    onSuccess: (saved) => {
      setResult(saved);
      setPreview(undefined);
      void qc.invalidateQueries({ queryKey: ['members'] });
    },
  });
  return (
    <Modal open onClose={upload.isPending ? () => {} : onClose} title="Import members">
      <div className="space-y-4">
        <p className="text-sm text-slate-600">
          Upload up to 50 members per CSV. Nothing is saved if any row has a mistake.
        </p>
        <p className="text-sm text-slate-600">
          To bring running memberships, fill <b>plan</b> (the exact plan name in GymOS) and <b>plan_end</b>{' '}
          (31/03/2027). Put any unpaid amount in <b>due_rupees</b>; it becomes an opening balance invoice without GST.
          Members may get your automatic welcome message.
        </p>
        <Button variant="secondary" onClick={downloadMemberTemplate}>
          Download CSV template
        </Button>
        <Field label="Home branch">
          <Select value={branch} disabled={upload.isPending} onChange={(event) => setBranch(event.target.value)}>
            <option value="">Default branch</option>
            {branches.data?.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Member CSV">
          <Input
            type="file"
            accept=".csv,text/csv"
            disabled={upload.isPending}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              setPreview(undefined);
              setResult(undefined);
              setFileError('');
              upload.reset();
              if (!file) return;
              try {
                if (file.size > 100_000) throw new Error('Choose a CSV smaller than 100 KB.');
                setPreview(parseMemberCsv(await file.text()));
              } catch (error) {
                setFileError(errorMessage(error));
              }
            }}
          />
        </Field>
        {fileError && <ErrorBox error={new Error(fileError)} />}
        {upload.error && <ErrorBox error={upload.error} />}
        {result && (
          <p role="status">
            Imported {result.imported} members, {result.memberships} memberships and {formatINR(result.openingDuePaise)}{' '}
            in opening balances.
          </p>
        )}
        {preview && (
          <>
            <p role="status">{preview.members.length} records ready to import.</p>
            <ul className="max-h-40 overflow-auto text-sm text-slate-600">
              {preview.members.map((member, index) => (
                <li key={index}>
                  {member.fullName} · {member.phone}
                  {member.plan && ' · ' + member.plan + ' until ' + formatDate(member.planEndsOn)}
                  {member.duePaise ? ' · ' + formatINR(member.duePaise) + ' due' : ''}
                </li>
              ))}
            </ul>
            <Button loading={upload.isPending} onClick={() => upload.mutate(preview)}>
              Import members
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}

type Form = z.input<typeof MemberCreateInput>;

function AddMemberModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [referrer, setReferrer] = useState<PickedMember | null>(null);
  const form = useForm<Form>({
    resolver: zodResolver(MemberCreateInput),
    defaultValues: { source: 'WALK_IN', tags: [] },
  });
  const sources = useQuery({
    queryKey: ['member-sources'],
    queryFn: () => api.get<{ code: string; labels: { en: string }; active: boolean }[]>('/admin/members/sources'),
    enabled: open,
  });
  const choices =
    sources.data?.filter((value) => value.active && ['WALK_IN', 'REFERRAL', 'OTHER'].includes(value.code)) ?? [];
  const create = useMutation({
    mutationFn: (v: unknown) => api.post<{ id: string }>('/gym/members', v),
    onSuccess: (m) => {
      qc.invalidateQueries({ queryKey: ['members'] });
      form.reset();
      setReferrer(null);
      onClose();
      nav(`/members/${m.id}?sell=1`);
    },
  });
  const err = form.formState.errors;
  const dup =
    create.error instanceof ApiError && create.error.code === 'MEMBER_PHONE_EXISTS'
      ? (create.error.details as { memberId?: string } | undefined)?.memberId
      : undefined;
  const opt = (v: unknown) => (v === '' ? undefined : v);

  return (
    <Modal open={open} onClose={onClose} title="Add member">
      <form
        onSubmit={form.handleSubmit((v) => {
          const source = choices.find((choice) => choice.code === v.source)?.code ?? choices[0]?.code;
          if (source) create.mutate({ ...v, source, referredByMemberId: referrer?.id });
        })}
        className="space-y-3"
      >
        <Field label="Full name" error={err.fullName?.message}>
          <Input {...form.register('fullName')} autoFocus />
        </Field>
        <Field label="Mobile" error={err.phone?.message}>
          <Input {...form.register('phone')} placeholder="98765 43210" inputMode="tel" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Email (optional)" error={err.email?.message}>
            <Input type="email" {...form.register('email', { setValueAs: opt })} />
          </Field>
          <Field label="Gender">
            <Select {...form.register('gender', { setValueAs: opt })}>
              <option value="">—</option>
              {GENDERS.map((g) => (
                <option key={g} value={g}>
                  {titleCase(g)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date of birth" error={err.dateOfBirth?.message}>
            <Input type="date" {...form.register('dateOfBirth', { setValueAs: opt })} />
          </Field>
          <Field label="Source">
            <Select {...form.register('source')}>
              {choices.map((source) => (
                <option key={source.code} value={source.code}>
                  {source.labels.en}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <MemberPicker label="Referred by (optional)" value={referrer} onChange={setReferrer} />
        {create.error && <ErrorBox error={errorMessage(create.error)} />}
        {sources.error && <ErrorBox error={errorMessage(sources.error)} />}
        {!sources.isLoading && !sources.error && choices.length === 0 && (
          <ErrorBox error="Ask your gym owner to enable a member source." />
        )}
        {dup && (
          <Link to={`/members/${dup}`} onClick={onClose} className="block text-sm text-brand-700 underline">
            Open the existing member →
          </Link>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending} disabled={!choices.length}>
            Save & sell membership
          </Button>
        </div>
      </form>
    </Modal>
  );
}
