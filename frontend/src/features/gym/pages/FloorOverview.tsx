import {
  LuArrowUpRight,
  LuCalendarClock,
  LuDumbbell,
  LuIndianRupee,
  LuPhoneCall,
  LuReceiptText,
  LuRefreshCw,
  LuScanLine,
  LuTarget,
  LuUsersRound,
} from 'react-icons/lu';
import type { IconType } from 'react-icons';
import { Link } from 'react-router';
import { formatINR, type DashboardStats } from '@gymos/shared';
import { useGym } from '../GymApp';
import './floor.css';

export function FloorOverview({
  data,
  refresh,
  fetching,
  updated,
}: {
  data: DashboardStats;
  refresh: () => void;
  fetching: boolean;
  updated: number;
}) {
  const { me, can, has } = useGym();
  const attendance = can('attendance.read') && has('attendance');
  const members = can('members.read') && has('members');
  const leads = can('leads.read') && has('leads');
  const money = can('billing.read') && has('billing');
  const now = new Date();
  return (
    <div className="floor">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-500">
            {now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            Good {now.getHours() < 12 ? 'morning' : now.getHours() < 17 ? 'afternoon' : 'evening'},{' '}
            {me.identity.fullName.split(' ')[0]}
          </h1>
        </div>
        <button
          onClick={refresh}
          disabled={fetching}
          className="inline-flex items-center gap-2 rounded-full border border-slate-200/90 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-60"
          aria-label="Refresh dashboard"
        >
          <LuRefreshCw aria-hidden className={fetching ? 'animate-spin motion-reduce:animate-none' : ''} />
          <span className="tabular-nums">
            {fetching
              ? 'Updating…'
              : 'Updated ' + new Date(updated).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
          </span>
        </button>
      </header>

      <section className="floor-hero">
        <div className="relative z-10 flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
          <div>
            <h2 className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-[#C6C0F6]">
              <LuDumbbell aria-hidden className="size-3.5" /> Gym floor
            </h2>
            <p className="mt-4 flex flex-wrap items-baseline gap-x-3.5">
              <strong className="text-5xl font-black tracking-tighter text-white tabular-nums sm:text-7xl">
                {data.checkInsToday}
              </strong>
              <span className="text-base font-semibold text-slate-200 sm:text-lg">Check-ins today</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {attendance && (
              <Link to="/attendance" className="floor-primary">
                <LuScanLine aria-hidden /> Attendance
              </Link>
            )}
            {members && (
              <Link to="/members">
                Members <LuArrowUpRight aria-hidden />
              </Link>
            )}
          </div>
        </div>
      </section>

      <h2 className="mt-7 text-sm font-bold uppercase tracking-wider text-slate-500">Daily overview</h2>
      <div className={'mt-3 grid gap-3.5 ' + (money ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
        <Metric
          icon={LuUsersRound}
          title="Active members"
          value={data.activeMembers}
          to={members ? '/members' : undefined}
        />
        {money && (
          <Metric
            icon={LuIndianRupee}
            title="Collected today"
            value={formatINR(data.revenueTodayPaise)}
            hint={formatINR(data.revenueMonthPaise) + ' this month'}
            to="/invoices"
          />
        )}
        <Metric icon={LuTarget} title="New leads" value={data.newLeads} to={leads ? '/leads' : undefined} />
      </div>

      <h2 className="mt-7 text-sm font-bold uppercase tracking-wider text-slate-500">Follow-up queue</h2>
      <div className={'queue mt-3 grid gap-3.5 ' + (money ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
        {money && (
          <Metric
            icon={LuReceiptText}
            title="Pending dues"
            value={formatINR(data.duesPaise)}
            warn={data.duesPaise > 0}
            to="/invoices?dues=1"
          />
        )}
        <Metric
          icon={LuCalendarClock}
          title="Renewals in 7 days"
          value={data.expiringIn7Days}
          warn={data.expiringIn7Days > 0}
          to={members ? '/members?membership=EXPIRING' : undefined}
        />
        <Metric
          icon={LuPhoneCall}
          title="Lead follow-ups due"
          value={data.followUpsDue}
          warn={data.followUpsDue > 0}
          to={leads ? '/leads?due=1' : undefined}
        />
      </div>
    </div>
  );
}

function Metric({
  icon: Icon,
  title,
  value,
  hint,
  warn,
  to,
}: {
  icon: IconType;
  title: string;
  value: string | number;
  hint?: string;
  warn?: boolean;
  to?: string;
}) {
  const body = (
    <>
      <span
        className={
          'grid size-11 shrink-0 place-items-center rounded-2xl ' +
          (warn ? 'bg-amber-100 text-amber-800' : 'bg-[#EBE7FD] text-[#514879]')
        }
      >
        <Icon aria-hidden className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</p>
        <p className="mt-0.5 text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums wrap-anywhere">
          {value}
        </p>
        {hint && <p className="mt-0.5 text-xs font-medium text-slate-500">{hint}</p>}
      </div>
      {to && <LuArrowUpRight aria-hidden className="size-4 shrink-0 self-start text-slate-400" />}
    </>
  );
  return to ? (
    <Link className={'floor-metric ' + (warn ? 'border-amber-200/90' : '')} to={to}>
      {body}
    </Link>
  ) : (
    <div className={'floor-metric ' + (warn ? 'border-amber-200/90' : '')}>{body}</div>
  );
}
