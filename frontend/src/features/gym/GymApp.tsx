import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import type { MeResponse, ModuleKey, Permission } from '@gymos/shared';
import type { IconType } from 'react-icons';
import {
  LuBoxes,
  LuCalendarDays,
  LuChartNoAxesCombined,
  LuClipboardList,
  LuClock3,
  LuContactRound,
  LuCreditCard,
  LuDumbbell,
  LuFileChartColumn,
  LuLayoutDashboard,
  LuList,
  LuLockKeyhole,
  LuLogOut,
  LuMegaphone,
  LuMenu,
  LuMessageSquareText,
  LuMonitor,
  LuReceiptText,
  LuSalad,
  LuScanLine,
  LuSettings,
  LuShoppingCart,
  LuTarget,
  LuTicketPercent,
  LuTrophy,
  LuGift,
  LuHandshake,
  LuUserRound,
  LuUserRoundCheck,
  LuUsersRound,
  LuWallet,
} from 'react-icons/lu';
import { gymPath, portalPath } from '../../lib/gym-path';
import { api, errorMessage, session, tryRefresh } from '../../lib/api';
import {
  Badge,
  Button,
  Card,
  cx,
  ErrorBox,
  Field,
  Loading,
  MobileInput,
  PasswordInput,
  tenDigits,
} from '../../components/ui';
import { AuthCard } from './AuthCard';
import KioskScreen from '../kiosk/KioskScreen';
import { AcceptInvite } from './pages/Invite';
import { Dashboard } from './pages/Dashboard';
import { MembersPage } from './pages/Members';
import { MemberDetailPage } from './pages/MemberDetail';
import { PlansPage } from './pages/Plans';
import { InvoicesPage, InvoiceDetailPage } from './pages/Billing';
import { AttendancePage } from './pages/Attendance';
import { LeadsPage } from './pages/Leads';
import { StaffPage } from './pages/Staff';
import { SettingsPage } from './pages/Settings';
import { ReportsPage } from './pages/Reports';
import { ForgotPassword, ResetStaffPassword, StaffAccount } from './pages/StaffAccount';
import { ChallengesPage, ReferralsPage } from './pages/Growth';
import { TrainingPage } from './pages/Training';
import { MasterListsPage } from '../../components/MasterListsPage';
import { ClassesPage, ExpensesPage, FeedbackPage } from './pages/Operations';
import { GstRegisterPage, RetentionPage } from './pages/Insights';
import { CommercePage } from './pages/Commerce';
import { CampaignsPage, CouponsPage } from './pages/Promotions';
import { OnlinePaymentsPage } from './pages/OnlinePayments';
import { CoachingWorkspace } from './pages/CoachingWorkspace';

// ───────────────────────── session context ─────────────────────────

interface GymSession {
  me: MeResponse;
  can: (p: Permission) => boolean;
  has: (m: ModuleKey) => boolean;
  reload: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<GymSession | null>(null);
export const useGym = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useGym outside GymApp');
  return c;
};

/** UX-only guards; the API enforces the same rules. */
export function Can({ permission, children }: { permission: Permission; children: ReactNode }) {
  return useGym().can(permission) ? <>{children}</> : null;
}

export default function GymApp({ slug }: { slug: string }) {
  const inAdmin = /^\/admin(?:\/|$)/.test(portalPath);
  const resetToken = new URLSearchParams(window.location.hash.slice(1)).get('reset');
  return (
    <BrowserRouter basename={gymPath + (inAdmin ? '/admin' : '/')}>
      <Routes>
        <Route path="/kiosk" element={<KioskScreen />} />
        <Route path="/invite" element={<AcceptInvite fromHash inAdmin={inAdmin} />} />
        <Route path="/invite/:token" element={<AcceptInvite inAdmin={inAdmin} />} />
        <Route
          path="/reset-password"
          element={resetToken ? <ResetStaffPassword token={resetToken} /> : <AcceptInvite fromHash inAdmin={inAdmin} />}
        />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="*" element={<Authed slug={slug} />} />
      </Routes>
    </BrowserRouter>
  );
}

function Authed({ slug }: { slug: string }) {
  const cache = useQueryClient();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [booting, setBooting] = useState(true);

  const reload = useCallback(async () => {
    const m = await api.get<MeResponse>('/admin/auth/me');
    setMe(m.tenant ? m : null);
  }, []);

  useEffect(() => {
    session.configure('gym', () => {
      cache.clear();
      setMe(null);
    });
    (async () => {
      if (session.token || (await tryRefresh())) await reload().catch(() => setMe(null));
      setBooting(false);
    })();
  }, [cache, reload]);

  const value = useMemo<GymSession | null>(
    () =>
      me && {
        me,
        can: (p) => me.permissions.includes(p),
        has: (m) => me.modules[m] === 'ENABLED',
        reload,
        logout: async () => {
          await api.post('/admin/auth/sign-out').catch(() => undefined);
          session.set(null);
          cache.clear();
          setMe(null);
        },
      },
    [cache, me, reload],
  );

  if (booting) return <Loading />;
  if (!value) return <StaffLogin slug={slug} onLogin={reload} />;
  return (
    <Ctx.Provider value={value}>
      <Shell />
    </Ctx.Provider>
  );
}

// ───────────────────────── layout ─────────────────────────

type NavGroup = 'Overview' | 'Floor & Members' | 'Coaching' | 'Money & Store' | 'Growth' | 'Admin';

const NAV: {
  to: string;
  label: string;
  icon: IconType;
  module: ModuleKey;
  perm: Permission;
  group: NavGroup;
}[] = [
  {
    to: '/',
    label: 'Dashboard',
    icon: LuLayoutDashboard,
    module: 'dashboard',
    perm: 'dashboard.read',
    group: 'Overview',
  },
  {
    to: '/members',
    label: 'Members',
    icon: LuUsersRound,
    module: 'members',
    perm: 'members.read',
    group: 'Floor & Members',
  },
  {
    to: '/leads',
    label: 'Leads',
    icon: LuTarget,
    module: 'leads',
    perm: 'leads.read',
    group: 'Floor & Members',
  },
  {
    to: '/attendance',
    label: 'Attendance',
    icon: LuScanLine,
    module: 'attendance',
    perm: 'attendance.read',
    group: 'Floor & Members',
  },
  {
    to: '/plans',
    label: 'Plans',
    icon: LuClipboardList,
    module: 'memberships',
    perm: 'plans.manage',
    group: 'Floor & Members',
  },
  {
    to: '/classes',
    label: 'Classes',
    icon: LuCalendarDays,
    module: 'classes',
    perm: 'classes.manage',
    group: 'Coaching',
  },
  {
    to: '/training',
    label: 'Personal training',
    icon: LuHandshake,
    module: 'training',
    perm: 'coaching.manage',
    group: 'Coaching',
  },
  {
    to: '/workouts',
    label: 'Workouts',
    icon: LuDumbbell,
    module: 'workouts',
    perm: 'coaching.manage',
    group: 'Coaching',
  },
  {
    to: '/nutrition',
    label: 'Nutrition',
    icon: LuSalad,
    module: 'diet',
    perm: 'coaching.manage',
    group: 'Coaching',
  },
  {
    to: '/invoices',
    label: 'Billing',
    icon: LuReceiptText,
    module: 'billing',
    perm: 'billing.read',
    group: 'Money & Store',
  },
  {
    to: '/online-payments',
    label: 'Payment review',
    icon: LuCreditCard,
    module: 'online_payments',
    perm: 'billing.read',
    group: 'Money & Store',
  },
  {
    to: '/expenses',
    label: 'Expenses',
    icon: LuWallet,
    module: 'expenses',
    perm: 'expenses.manage',
    group: 'Money & Store',
  },
  {
    to: '/pos',
    label: 'Point of sale',
    icon: LuShoppingCart,
    module: 'pos',
    perm: 'pos.sell',
    group: 'Money & Store',
  },
  {
    to: '/inventory',
    label: 'Inventory',
    icon: LuBoxes,
    module: 'inventory',
    perm: 'inventory.manage',
    group: 'Money & Store',
  },
  {
    to: '/reports',
    label: 'Reports',
    icon: LuChartNoAxesCombined,
    module: 'reports',
    perm: 'reports.read',
    group: 'Growth',
  },
  {
    to: '/gst',
    label: 'GST register',
    icon: LuFileChartColumn,
    module: 'advanced_reports',
    perm: 'reports.read',
    group: 'Growth',
  },
  {
    to: '/retention',
    label: 'Retention',
    icon: LuUserRoundCheck,
    module: 'retention',
    perm: 'reports.read',
    group: 'Growth',
  },
  {
    to: '/feedback',
    label: 'Feedback',
    icon: LuMessageSquareText,
    module: 'feedback',
    perm: 'feedback.read',
    group: 'Growth',
  },
  {
    to: '/campaigns',
    label: 'Campaigns',
    icon: LuMegaphone,
    module: 'campaigns',
    perm: 'campaigns.manage',
    group: 'Growth',
  },
  {
    to: '/challenges',
    label: 'Challenges',
    icon: LuTrophy,
    module: 'engagement',
    perm: 'campaigns.manage',
    group: 'Growth',
  },
  {
    to: '/referrals',
    label: 'Referrals',
    icon: LuGift,
    module: 'coupons',
    perm: 'coupons.manage',
    group: 'Growth',
  },
  {
    to: '/coupons',
    label: 'Coupons',
    icon: LuTicketPercent,
    module: 'coupons',
    perm: 'coupons.manage',
    group: 'Growth',
  },
  {
    to: '/staff',
    label: 'Staff',
    icon: LuContactRound,
    module: 'staff',
    perm: 'staff.manage',
    group: 'Admin',
  },
  {
    to: '/settings',
    label: 'Settings',
    icon: LuSettings,
    module: 'settings',
    perm: 'settings.manage',
    group: 'Admin',
  },
  {
    to: '/master-lists',
    label: 'Master lists',
    icon: LuList,
    module: 'settings',
    perm: 'members.read',
    group: 'Admin',
  },
];

const NAV_GROUPS: NavGroup[] = ['Overview', 'Floor & Members', 'Coaching', 'Money & Store', 'Growth', 'Admin'];

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function Shell() {
  const { me, can, has, logout } = useGym();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const suspended = me.tenant!.status === 'SUSPENDED';

  const visibleNav = NAV.filter((n) => can(n.perm) && me.modules[n.module] !== 'DISABLED');

  return (
    <div className="flex min-h-screen bg-[#F3F2F6]">
      <aside
        className={cx(
          'gym-rail no-print fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="border-b px-4 py-4">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 text-[#D8FF3A]">
              <LuDumbbell aria-hidden className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[15px] font-bold tracking-tight text-white">{me.tenant!.name}</p>
              <p className="font-mono text-[11px] text-slate-400">Code {me.tenant!.gymCode}</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-3 text-sm" aria-label="Gym navigation">
          {NAV_GROUPS.map((group) => {
            const items = visibleNav.filter((item) => item.group === group);
            if (!items.length) return null;
            return (
              <div key={group} className="space-y-0.5">
                {group !== 'Overview' && (
                  <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                    {group}
                  </p>
                )}
                {items.map(({ icon: Icon, ...n }) => (
                  <NavLink
                    key={n.to}
                    to={n.to}
                    end={n.to === '/'}
                    className={({ isActive }) =>
                      cx(
                        'flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium',
                        isActive && 'font-bold',
                      )
                    }
                  >
                    <Icon aria-hidden className="size-4 shrink-0" />
                    <span className="flex-1 truncate">{n.label}</span>
                    {!has(n.module) && <Badge color="amber">soon</Badge>}
                  </NavLink>
                ))}
              </div>
            );
          })}
          <div className="border-t border-white/10 pt-2">
            <NavLink to="/account" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium">
              <LuUserRound aria-hidden className="size-4 shrink-0" />
              My account
            </NavLink>
          </div>
        </nav>

        <div className="border-t p-3.5 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 font-bold text-[#D8FF3A]">
              {initials(me.identity.fullName)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-white">{me.identity.fullName}</p>
              <p className="truncate text-[11px] capitalize text-slate-400">
                {me.user?.roleKey?.replace('_', ' ').toLowerCase()}
              </p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <a
              href={gymPath + '/kiosk'}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 font-medium text-slate-200 transition hover:bg-white/10"
            >
              <LuMonitor className="size-3.5" aria-hidden />
              Kiosk
            </a>
            <button
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 font-medium text-slate-200 transition hover:bg-white/10"
              onClick={logout}
            >
              <LuLogOut className="size-3.5" aria-hidden />
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {open && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/45 backdrop-blur-xs lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 py-3 backdrop-blur-xs lg:hidden">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setOpen(true)}
              aria-label="Open navigation menu"
              className="grid size-9 place-items-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              <LuMenu aria-hidden className="size-5" />
            </button>
            <div>
              <p className="text-sm font-bold text-slate-900">{me.tenant!.name}</p>
              <p className="font-mono text-[11px] text-slate-500">{me.tenant!.gymCode}</p>
            </div>
          </div>
          <span className="grid size-8 place-items-center rounded-full bg-[#1D1E25] text-xs font-bold text-[#D8FF3A]">
            {initials(me.identity.fullName)}
          </span>
        </header>

        {suspended && (
          <div className="bg-red-600 px-4 py-2.5 text-center text-xs font-semibold tracking-wide text-white sm:text-sm">
            This gym account is suspended – read-only mode. Contact GymOS support.
          </div>
        )}

        <main className="mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">
          <Routes>
            <Route
              path="/"
              element={
                <Gate module="dashboard">
                  <Dashboard />
                </Gate>
              }
            />
            <Route
              path="/members"
              element={
                <Gate module="members">
                  <MembersPage />
                </Gate>
              }
            />
            <Route
              path="/members/:id"
              element={
                <Gate module="members">
                  <MemberDetailPage />
                </Gate>
              }
            />
            <Route
              path="/workouts"
              element={
                <Gate module="workouts">
                  <CoachingWorkspace module="workouts" />
                </Gate>
              }
            />
            <Route
              path="/nutrition"
              element={
                <Gate module="diet">
                  <CoachingWorkspace module="diet" />
                </Gate>
              }
            />
            <Route
              path="/leads"
              element={
                <Gate module="leads">
                  <LeadsPage />
                </Gate>
              }
            />
            <Route
              path="/attendance"
              element={
                <Gate module="attendance">
                  <AttendancePage />
                </Gate>
              }
            />
            <Route
              path="/invoices"
              element={
                <Gate module="billing">
                  <InvoicesPage />
                </Gate>
              }
            />
            <Route
              path="/invoices/:id"
              element={
                <Gate module="billing">
                  <InvoiceDetailPage />
                </Gate>
              }
            />
            <Route
              path="/plans"
              element={
                <Gate module="memberships">
                  <PlansPage />
                </Gate>
              }
            />
            <Route
              path="/reports"
              element={
                <Gate module="reports">
                  <ReportsPage />
                </Gate>
              }
            />
            <Route
              path="/staff"
              element={
                <Gate module="staff">
                  <StaffPage />
                </Gate>
              }
            />
            <Route
              path="/settings"
              element={
                <Gate module="settings">
                  <SettingsPage />
                </Gate>
              }
            />
            <Route
              path="/master-lists"
              element={
                <Gate module="settings">
                  <MasterListsPage editable={me.user?.roleKey === 'OWNER' && can('settings.manage')} />
                </Gate>
              }
            />
            <Route path="/account" element={<StaffAccount />} />
            <Route
              path="/classes"
              element={
                <Gate module="classes">
                  <ClassesPage />
                </Gate>
              }
            />
            <Route
              path="/expenses"
              element={
                <Gate module="expenses">
                  <ExpensesPage />
                </Gate>
              }
            />
            <Route
              path="/feedback"
              element={
                <Gate module="feedback">
                  <FeedbackPage />
                </Gate>
              }
            />
            <Route
              path="/gst"
              element={
                <Gate module="advanced_reports">
                  <GstRegisterPage />
                </Gate>
              }
            />
            <Route
              path="/retention"
              element={
                <Gate module="retention">
                  <RetentionPage />
                </Gate>
              }
            />
            <Route
              path="/inventory"
              element={
                <Gate module="inventory">
                  <CommercePage key="inventory" mode="inventory" />
                </Gate>
              }
            />
            <Route
              path="/pos"
              element={
                <Gate module="pos">
                  <CommercePage key="pos" mode="pos" />
                </Gate>
              }
            />
            <Route
              path="/campaigns"
              element={
                <Gate module="campaigns">
                  <CampaignsPage />
                </Gate>
              }
            />
            <Route
              path="/challenges"
              element={
                <Gate module="engagement">
                  <ChallengesPage />
                </Gate>
              }
            />
            <Route
              path="/referrals"
              element={
                <Gate module="coupons">
                  <ReferralsPage />
                </Gate>
              }
            />
            <Route
              path="/training"
              element={
                <Gate module="training">
                  <TrainingPage />
                </Gate>
              }
            />
            <Route
              path="/coupons"
              element={
                <Gate module="coupons">
                  <CouponsPage />
                </Gate>
              }
            />
            <Route
              path="/online-payments"
              element={
                <Gate module="online_payments">
                  <OnlinePaymentsPage />
                </Gate>
              }
            />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

function Gate({ module, children }: { module: ModuleKey; children: ReactNode }) {
  const { me, can } = useGym();
  const { pathname } = useLocation();
  const nav = NAV.find((item) => pathname === item.to || (item.to !== '/' && pathname.startsWith(item.to + '/')));
  if (nav && !can(nav.perm) && !(nav.to === '/master-lists' && can('settings.manage'))) {
    return <Card className="mx-auto mt-10 max-w-md text-center">Your role cannot open this screen.</Card>;
  }
  const state = me.modules[module];
  if (state === 'ENABLED') return <>{children}</>;
  return (
    <Card className="mx-auto mt-10 max-w-md text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-slate-100 text-slate-600">
        {state === 'COMING_SOON' ? <LuClock3 aria-hidden className="size-6" /> : <LuLockKeyhole aria-hidden className="size-6" />}
      </span>
      <p className="mt-3 text-base font-bold text-slate-900">
        {state === 'COMING_SOON' ? 'Coming soon' : 'Not in your plan'}
      </p>
      <p className="mt-1 text-sm text-slate-500">
        {state === 'COMING_SOON' ? 'We are building this feature.' : 'Upgrade your GymOS plan to unlock this module.'}
      </p>
    </Card>
  );
}

function StaffLogin({ slug, onLogin }: { slug: string; onLogin: () => Promise<void> }) {
  const invited = useLocation().state as { mobile?: string | null; passwordSet?: boolean } | null;
  const [mobile, setMobile] = useState(tenDigits(invited?.mobile ?? ''));
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // The API field is named email for older clients and also accepts a mobile number.
      const r = await api.post<{ accessToken: string }>('/admin/auth/sign-in', { email: mobile, password });
      session.set(r.accessToken);
      await onLogin();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard title={`Sign in to ${slug}`} subtitle="Use your mobile number and password.">
      <form onSubmit={submit} className="space-y-4">
        {invited?.passwordSet && (
          <p role="status" className="rounded-md bg-accent px-3 py-2 text-sm">
            Your account is ready. Sign in to continue.
          </p>
        )}
        <Field label="Mobile number">
          <MobileInput autoFocus={!mobile} autoComplete="username" value={mobile} onChange={setMobile} required />
        </Field>
        <Field label="Password">
          <PasswordInput
            autoFocus={Boolean(mobile)}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>
        {error && <ErrorBox error={error} />}
        <Button type="submit" size="lg" loading={busy} className="w-full">
          Sign in
        </Button>
        <div className="flex items-center justify-between text-sm">
          <a href={gymPath + '/admin/forgot-password'} className="text-primary hover:underline">
            Forgot password?
          </a>
          <a href={gymPath ? gymPath + '/' : '/member-app/'} className="text-muted-foreground hover:underline">
            Member portal
          </a>
        </div>
      </form>
    </AuthCard>
  );
}
