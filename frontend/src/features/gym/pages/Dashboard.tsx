import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { type DashboardStats } from '@gymos/shared';
import { api, ApiError } from '../../../lib/api';
import { daysFromToday, formatDate, formatTime } from '../../../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, PageHeader, StatusBadge, Table, Td } from '../../../components/ui';
import { FloorOverview } from './FloorOverview';

export function Dashboard() {
  const [memberFilter, setMemberFilter] = useState('');
  const { data, dataUpdatedAt, error, isFetching, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<DashboardStats>('/gym/dashboard'),
    refetchInterval: 60_000,
  });
  if (error && !data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Dashboard" />
        <Card title="Could not load dashboard">
          <ErrorBox error={error} />
          {error instanceof ApiError && error.requestId && (
            <p className="mt-2 font-mono text-xs text-slate-500">Request ID {error.requestId}</p>
          )}
          <Button className="mt-3" loading={isFetching} onClick={() => void refetch()}>
            Retry dashboard
          </Button>
        </Card>
      </div>
    );
  }
  if (!data) return <div role="status" aria-label="Loading gym dashboard" className="gym-skeleton"><div /><div /><div /><div /></div>;
  const visibleCheckIns = data.recentCheckIns.filter((checkIn) => checkIn.memberName.toLowerCase().includes(memberFilter.trim().toLowerCase()));
  return (
    <>
      <FloorOverview data={data} updated={dataUpdatedAt} fetching={isFetching} refresh={() => void refetch()} />
      {error && (
        <div role="alert" className="mt-4 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-800 ring-1 ring-amber-200">
          Refresh failed. Showing the last available figures.
        </div>
      )}
      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card
          title="Renewals coming up"
          actions={
            <Link to="/members?membership=EXPIRING" className="text-xs font-semibold text-brand-600 hover:underline">
              See all →
            </Link>
          }
        >
          {data.expiring.length === 0 ? (
            <Empty title="No memberships ending this week" />
          ) : (
            <Table head={['Member', 'Ends', '']}>
              {data.expiring.map((e) => {
                const d = daysFromToday(e.endDate);
                return (
                  <tr key={e.memberId} className="transition hover:bg-slate-50/70">
                    <Td>
                      <Link to={`/members/${e.memberId}`} className="font-semibold text-slate-900 hover:text-brand-600 hover:underline">
                        {e.fullName}
                      </Link>
                      <p className="font-mono text-xs text-slate-500">{e.phone}</p>
                    </Td>
                    <Td className="tabular-nums">{formatDate(e.endDate)}</Td>
                    <Td className="text-right">
                      <Badge color={d <= 1 ? 'red' : 'amber'}>
                        {d === 0 ? 'Today' : `${d} ${d === 1 ? 'day' : 'days'}`}
                      </Badge>
                    </Td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Card>
        <Card
          title="Latest check-ins"
          actions={
            <Link to="/attendance" className="text-xs font-semibold text-brand-600 hover:underline">
              Attendance →
            </Link>
          }
        >
          {data.recentCheckIns.length > 0 && <label className="gym-search"><span className="sr-only">Filter recent check-ins by member name</span><input type="search" placeholder="Filter by member name" value={memberFilter} onChange={(event) => setMemberFilter(event.target.value)} /></label>}
          {data.recentCheckIns.length === 0 ? (
            <Empty title="No check-ins yet">Open the kiosk screen at the entrance so members can scan in.</Empty>
          ) : visibleCheckIns.length === 0 ? (<p className="py-4 text-sm text-slate-600">No recent check-ins match this name.</p>) : (
            <Table head={['Time', 'Member', 'Result']}>
              {visibleCheckIns.map((a) => (
                <tr key={a.id} className="transition hover:bg-slate-50/70">
                  <Td className="font-mono text-xs text-slate-500 tabular-nums">{formatTime(a.checkedInAt)}</Td>
                  <Td>
                    <Link to={`/members/${a.memberId}`} className="font-semibold text-slate-900 hover:text-brand-600 hover:underline">
                      {a.memberName}
                    </Link>
                  </Td>
                  <Td>
                    <StatusBadge status={a.outcome} />
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
