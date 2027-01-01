import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { LuArrowUpRight, LuBuilding2, LuDumbbell, LuPlus } from 'react-icons/lu';
import type { Tenant } from '@gymos/shared';
import { api, errorMessage } from '../../lib/api';
import { Card, ErrorBox, Loading, StatusBadge } from '../../components/ui';
import { formatDate } from '../../lib/format';

const stages = [
  ['live', 'Live', '#8AAB16'],
  ['setup', 'Setup', '#8174B8'],
  ['test', 'Test', '#8b5cf6'],
  ['paused', 'Paused', '#f59e0b'],
  ['closed', 'Closed', '#94a3b8'],
] as const;
type Totals = Record<(typeof stages)[number][0] | 'total', number>;

export function VendorDashboard({ canCreate }: { canCreate: boolean }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const stats = useQuery({
    queryKey: ['v-stats'],
    queryFn: () => api.get<Totals>('/platform/dashboard'),
    refetchInterval: 60000,
  });
  const gyms = useQuery({
    queryKey: ['v-tenants', query, '', undefined],
    queryFn: () => api.page<Tenant & { lifecycle?: string }>('/platform/tenants', { q: query, status: '' }),
    refetchInterval: 60000,
  });
  if (stats.error && !stats.data) return <ErrorBox error={errorMessage(stats.error)} />;
  if (!stats.data) return <Loading />;
  const counts = stats.data;
  const liveRate = counts.total > 0 ? Math.round((counts.live / counts.total) * 100) : 0;

  return (
    <>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">Operator console</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">Gym network</h1>
        </div>
        {canCreate && (
          <Link
            to="/gyms/new"
            className="inline-flex items-center gap-2 rounded-xl bg-[#D8FF3A] px-4 py-2.5 text-sm font-semibold text-[#1D1E25] shadow-xs transition hover:bg-[#C4EB27]"
          >
            <LuPlus aria-hidden className="size-4 text-[#1D1E25]" />
            Create gym
          </Link>
        )}
      </header>

      <section className="floor-hero network-hero">
        <div className="relative z-10 flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
          <div>
            <h2 className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-[#D8FF3A]">
              <LuDumbbell aria-hidden className="size-3.5" />
              Network overview
            </h2>
            <div className="mt-5 flex flex-wrap items-center gap-8">
              <div>
                <p className="text-4xl font-black tracking-tight tabular-nums sm:text-5xl">{counts.total}</p>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-slate-300">Total gyms</p>
              </div>
              <div className="border-l border-white/20 pl-8">
                <p className="text-4xl font-black tracking-tight text-[#D8FF3A] tabular-nums sm:text-5xl">{counts.live}</p>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-slate-300">Live gyms</p>
              </div>
              <div className="border-l border-white/20 pl-8">
                <p className="text-4xl font-black tracking-tight tabular-nums sm:text-5xl">{liveRate}%</p>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-slate-300">Active rate</p>
              </div>
            </div>
          </div>
          <Link className="self-start sm:self-end" to="/gyms">
            Manage gyms <LuArrowUpRight aria-hidden />
          </Link>
        </div>
      </section>

      {stats.error && (
        <div className="mt-4">
          <ErrorBox error={errorMessage(stats.error)} />
        </div>
      )}

      <div className="mt-6 grid items-start gap-5 xl:grid-cols-[2fr_3fr]">
        <Card title="Gyms by status">
          <div aria-hidden className="mb-4 flex h-3 overflow-hidden rounded-full bg-slate-100">
            {stages.map(([key, , color]) => (
              <div
                key={key}
                style={{ backgroundColor: color, width: (counts[key] / Math.max(1, counts.total)) * 100 + '%' }}
              />
            ))}
          </div>
          <div className="divide-y divide-slate-100">
            {stages.map(([key, label, color]) => (
              <Link
                key={key}
                className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-3 text-sm transition hover:bg-slate-50"
                to={'/gyms?status=' + key.toUpperCase()}
              >
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <span className="flex-1 font-medium text-slate-700">{label}</span>
                <strong className="font-bold text-slate-900 tabular-nums">{counts[key]}</strong>
                <LuArrowUpRight aria-hidden className="size-4 text-slate-400" />
              </Link>
            ))}
          </div>
        </Card>

        <Card
          title="Gym directory"
          actions={
            <Link to="/gyms" className="text-xs font-semibold text-brand-600 hover:underline">
              View all →
            </Link>
          }
        >
          <form className="gym-search" role="search" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); }}>
            <input type="search" aria-label="Search gym directory" placeholder="Search gyms by name" value={search} onChange={(event) => { setSearch(event.target.value); if (!event.target.value) setQuery(''); }} />
            <button type="submit">Search</button>
          </form>
          {gyms.error ? (
            <ErrorBox error={errorMessage(gyms.error)} />
          ) : !gyms.data ? (
            <Loading />
          ) : !gyms.data.data.length ? (
            <p className="py-8 text-center text-sm text-slate-500">{query ? 'No gyms match your search.' : 'No gyms registered yet.'}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {gyms.data.data.slice(0, 5).map((t) => (
                <Link
                  className="-mx-2 flex items-center gap-3.5 rounded-xl px-2 py-3 transition first:pt-2 hover:bg-slate-50"
                  key={t.id}
                  to={'/gyms/' + t.id}
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#EBE7FD] text-[#514879]">
                    <LuBuilding2 aria-hidden className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm font-semibold text-slate-900">{t.name}</strong>
                    <span className="text-xs text-slate-500">
                      {t.planName ?? 'No plan'} · {formatDate(t.createdAt)}
                    </span>
                  </span>
                  <StatusBadge status={t.lifecycle ?? t.status} />
                  <LuArrowUpRight aria-hidden className="size-4 shrink-0 text-slate-400" />
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
