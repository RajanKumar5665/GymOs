import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { LuArrowUpRight, LuBuilding2, LuPlus, LuDumbbell } from 'react-icons/lu';
import type { Tenant } from '@gymos/shared';
import { api, errorMessage } from '../../lib/api';
import { Card, ErrorBox, Loading, StatusBadge } from '../../components/ui';
import { formatDate } from '../../lib/format';

const stages = [
  ['live', 'Live', '#5f8e28'],
  ['setup', 'Setup', '#5379ae'],
  ['test', 'Test', '#8b6bb4'],
  ['paused', 'Paused', '#d39230'],
  ['closed', 'Closed', '#86918a'],
] as const;
type Totals = Record<(typeof stages)[number][0] | 'total', number>;

export function VendorDashboard({ canCreate }: { canCreate: boolean }) {
  const stats = useQuery({
    queryKey: ['v-stats'],
    queryFn: () => api.get<Totals>('/platform/dashboard'),
    refetchInterval: 60000,
  });
  const gyms = useQuery({
    queryKey: ['v-tenants', '', '', undefined],
    queryFn: () => api.page<Tenant & { lifecycle?: string }>('/platform/tenants', { q: '', status: '' }),
    refetchInterval: 60000,
  });
  if (stats.error && !stats.data) return <ErrorBox error={errorMessage(stats.error)} />;
  if (!stats.data) return <Loading />;
  const counts = stats.data;
  return (
    <>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[.18em] text-stone-500">Operator console</p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Gym network</h1>
        </div>
        {canCreate && (
          <Link
            to="/gyms/new"
            className="flex items-center gap-2 rounded-xl bg-[#1b251d] px-4 py-3 text-sm font-semibold text-white hover:bg-[#354731]"
          >
            <LuPlus aria-hidden className="text-lime-300" />
            Create gym
          </Link>
        )}
      </header>
      <section className="floor-hero network-hero">
        <div className="relative z-10">
          <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.18em] text-lime-300">
            <LuDumbbell aria-hidden className="size-5" />
            Network overview
          </h2>
          <div className="my-5 flex items-center gap-6">
            {(
              [
                ['total', 'Total gyms'],
                ['live', 'Live gyms'],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="border-white/30 last:border-l last:pl-6">
                <p className="text-5xl font-extrabold tracking-tight">{counts[k]}</p>
                <p className="mt-1 text-sm text-stone-200">{label}</p>
              </div>
            ))}
          </div>
          <Link className="floor-primary" to="/gyms">
            Manage gyms <LuArrowUpRight aria-hidden />
          </Link>
        </div>
      </section>
      {stats.error && <ErrorBox error={errorMessage(stats.error)} />}
      <div className="mt-5 grid items-start gap-5 xl:grid-cols-[2fr_3fr]">
        <Card title="Gyms by status">
          <div aria-hidden className="mb-4 flex h-3 overflow-hidden rounded-full bg-stone-100">
            {stages.map(([key, , color]) => (
              <div
                key={key}
                style={{ backgroundColor: color, width: (counts[key] / Math.max(1, counts.total)) * 100 + '%' }}
              />
            ))}
          </div>
          {stages.map(([key, label, color]) => (
            <Link
              key={key}
              className="flex items-center gap-3 border-b border-stone-100 py-3 text-sm last:border-0 hover:bg-stone-50"
              to={'/gyms?status=' + key.toUpperCase()}
            >
              <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
              <span className="flex-1">{label}</span>
              <strong className="tabular-nums">{counts[key]}</strong>
              <LuArrowUpRight aria-hidden className="text-stone-500" />
            </Link>
          ))}
        </Card>
        <Card
          title="Gym directory"
          actions={
            <Link to="/gyms" className="text-sm font-semibold text-green-800 hover:underline">
              View all
            </Link>
          }
        >
          {gyms.error ? (
            <ErrorBox error={errorMessage(gyms.error)} />
          ) : !gyms.data ? (
            <Loading />
          ) : !gyms.data.data.length ? (
            <p className="py-6 text-sm text-stone-600">No gyms registered yet.</p>
          ) : (
            gyms.data.data.slice(0, 5).map((t) => (
              <Link
                className="flex items-center gap-3 border-b border-stone-100 py-3 first:pt-0 last:border-0 hover:bg-stone-50"
                key={t.id}
                to={'/gyms/' + t.id}
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-lime-100 text-lime-950">
                  <LuBuilding2 aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-sm">{t.name}</strong>
                  <span className="text-xs text-stone-500">
                    {t.planName ?? 'No plan'} · {formatDate(t.createdAt)}
                  </span>
                </span>
                <StatusBadge status={t.lifecycle ?? t.status} />
                <LuArrowUpRight aria-hidden className="shrink-0 text-stone-500" />
              </Link>
            ))
          )}
        </Card>
      </div>
    </>
  );
}
