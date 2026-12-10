import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { LuLibraryBig, LuSearch } from 'react-icons/lu';
import type { CoachingMember, MemberSummary } from '@gymos/shared';
import { api } from '../../../lib/api';
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader } from '../../../components/ui';
import { useGym } from '../GymApp';
import { MemberCoaching } from './Coaching';
import { CoachingTools } from './CoachingTools';

export function CoachingWorkspace({ module }: { module: 'workouts' | 'diet' }) {
  const { can } = useGym();
  if (!can('coaching.manage')) return <Empty title="You do not have access to coaching" />;
  return <Workspace key={module} module={module} />;
}

function Workspace({ module }: { module: 'workouts' | 'diet' }) {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [foodLibrary, setFoodLibrary] = useState(false);
  const member = params.get('member') ?? '';
  const members = useQuery({
    queryKey: ['coaching-workspace-members', term],
    queryFn: () => api.get<CoachingMember[]>('/admin/coaching/members', { q: term }),
  });
  const selection = useQuery({
    queryKey: ['member', member],
    enabled: !!member,
    queryFn: () => api.get<MemberSummary>('/admin/members/' + member),
  });
  return (
    <div className="space-y-4">
      <PageHeader
        title={module === 'workouts' ? 'Workouts' : 'Nutrition'}
        actions={
          module === 'diet' && (
            <Button variant="secondary" onClick={() => setFoodLibrary(true)}>
              <LuLibraryBig aria-hidden /> Food library
            </Button>
          )
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(15rem,19rem)_1fr]">
        <Card title="Members">
          <form
            className="mb-3 flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setTerm(search.trim());
            }}
          >
            <div className="min-w-0 flex-1">
              <Field label="Search by name or phone">
                <Input value={search} onChange={(event) => setSearch(event.target.value)} />
              </Field>
            </div>
            <Button type="submit" variant="secondary" aria-label="Search members">
              <LuSearch aria-hidden />
            </Button>
          </form>
          {members.error ? (
            <ErrorBox error={members.error} />
          ) : !members.data ? (
            <Loading />
          ) : (
            <ul className="max-h-[28rem] divide-y divide-slate-200 overflow-auto">
              {members.data.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-pressed={item.id === member}
                    className={
                      'w-full rounded-md px-2 py-2 text-left text-sm hover:bg-slate-50 ' +
                      (item.id === member ? 'bg-brand-50 text-brand-700' : '')
                    }
                    onClick={() => setParams({ member: item.id })}
                  >
                    <span className="block font-medium">{item.fullName}</span>
                    <span className="text-xs text-slate-500">
                      {item.memberCode} · {item.phone}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {members.data?.length === 0 && <Empty title="No matching members" />}
        </Card>
        <div className="min-w-0 space-y-3">
          {selection.error ? (
            <ErrorBox error={selection.error} />
          ) : member && !selection.data ? (
            <Loading />
          ) : selection.data ? (
            <>
              <h2 className="text-lg font-semibold">{selection.data.fullName}</h2>
              <MemberCoaching key={member} memberId={member} kind={module === 'workouts' ? 'WORKOUT' : 'DIET'} />
            </>
          ) : (
            <Card>
              <Empty title="Select a member to manage their plans and journal" />
            </Card>
          )}
        </div>
      </div>
      {foodLibrary && (
        <CoachingTools tool="foods" module="diet" memberId={member} onClose={() => setFoodLibrary(false)} />
      )}
    </div>
  );
}
