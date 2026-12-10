import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { type DashboardStats } from '@gymos/shared';
import { api, ApiError } from '../../../lib/api';
import { daysFromToday, formatDate, formatTime } from '../../../lib/format';
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, StatusBadge, Table, Td } from '../../../components/ui';
import { FloorOverview } from './FloorOverview';

export function Dashboard() {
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
            <p className="mt-2 text-xs text-slate-500">Request ID {error.requestId}</p>
          )}
          <Button className="mt-3" loading={isFetching} onClick={() => void refetch()}>
            Retry dashboard
          </Button>
        </Card>
      </div>
    );
  }
  if (!data) return <Loading />;
  return (
    <>
      <FloorOverview data={data} updated={dataUpdatedAt} fetching={isFetching} refresh={() => void refetch()} />
      {error && (
        <div role="alert" className="mb-4 text-sm text-amber-800">
          Refresh failed. Showing the last available figures.
        </div>
      )}
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card
          title="Renewals coming up"
          actions={
            <Link to="/members?membership=EXPIRING" className="text-xs text-brand-700 hover:underline">
              See all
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
                  <tr key={e.memberId}>
                    <Td>
                      <Link to={`/members/${e.memberId}`} className="font-medium hover:underline">
                        {e.fullName}
                      </Link>
                      <p className="text-xs text-slate-500">{e.phone}</p>
                    </Td>
                    <Td>{formatDate(e.endDate)}</Td>
                    <Td className="text-right text-xs font-medium text-amber-700">
                      {d === 0 ? 'today' : `${d} ${d === 1 ? 'day' : 'days'}`}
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
            <Link to="/attendance" className="text-xs text-brand-700 hover:underline">
              Attendance
            </Link>
          }
        >
          {data.recentCheckIns.length === 0 ? (
            <Empty title="No check-ins yet">Open the kiosk screen at the entrance so members can scan in.</Empty>
          ) : (
            <Table head={['Time', 'Member', 'Result']}>
              {data.recentCheckIns.map((a) => (
                <tr key={a.id}>
                  <Td className="text-slate-500">{formatTime(a.checkedInAt)}</Td>
                  <Td>
                    <Link to={`/members/${a.memberId}`} className="hover:underline">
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
