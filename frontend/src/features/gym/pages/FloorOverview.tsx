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
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-stone-500">
            {now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
            Good {now.getHours() < 12 ? 'morning' : now.getHours() < 17 ? 'afternoon' : 'evening'},{' '}
            {me.identity.fullName.split(' ')[0]}
          </h1>
        </div>
        <button
          onClick={refresh}
          disabled={fetching}
          className="flex items-center gap-2 rounded-full border border-stone-300 bg-white px-3 py-2 text-xs font-medium hover:bg-stone-100"
          aria-label="Refresh dashboard"
        >
          <LuRefreshCw aria-hidden className={fetching ? 'animate-spin motion-reduce:animate-none' : ''} />
          {fetching
            ? 'Updating…'
            : 'Updated ' + new Date(updated).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
        </button>
      </header>
      <section className="floor-hero">
        <div className="relative z-10">
          <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.19em] text-lime-300">
            <LuDumbbell aria-hidden className="size-5" /> Gym floor
          </h2>
          <p className="my-4 flex flex-wrap items-baseline gap-x-4">
            <strong className="text-6xl font-black tracking-tighter sm:text-7xl">{data.checkInsToday}</strong>
            <span className="text-lg font-semibold">Check-ins today</span>
          </p>
          <div className="flex flex-wrap gap-2">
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
      <h2 className="mt-5 text-lg font-bold tracking-tight">Daily overview</h2>
      <div className={'mt-3 grid gap-3 ' + (money ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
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
      <h2 className="mt-5 text-lg font-bold tracking-tight">Follow-up queue</h2>
      <div className={'queue mt-3 grid gap-3 ' + (money ? 'md:grid-cols-3' : 'md:grid-cols-2')}>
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
          'grid size-10 shrink-0 place-items-center rounded-xl ' +
          (warn ? 'bg-amber-100 text-amber-800' : 'bg-lime-100 text-lime-900')
        }
      >
        <Icon aria-hidden className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-stone-600">{title}</p>
        <p className="text-2xl font-extrabold tracking-tight wrap-anywhere">{value}</p>
        {hint && <p className="text-xs text-stone-500">{hint}</p>}
      </div>
      {to && <LuArrowUpRight aria-hidden className="shrink-0 self-start text-stone-500" />}
    </>
  );
  return to ? (
    <Link className="floor-metric" to={to}>
      {body}
    </Link>
  ) : (
    <div className="floor-metric">{body}</div>
  );
}
