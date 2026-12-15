import { gymPath, portalPath } from '../../lib/gym-path';
﻿import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import type { MeResponse, ModuleKey, Permission } from '@gymos/shared';
import type { IconType } from 'react-icons';
import {
  LuCalendarDays,
  LuChartNoAxesCombined,
  LuClipboardList,
  LuDumbbell,
  LuLayoutDashboard,
  LuList,
  LuLockKeyhole,
  LuMenu,
  LuMessageSquareText,
  LuReceiptText,
  LuSalad,
  LuScanLine,
  LuSettings,
  LuTarget,
  LuUserRound,
  LuUsersRound,
  LuWallet,
  LuClock3,
  LuContactRound,
  LuFileChartColumn,
  LuUserRoundCheck,
  LuBoxes,
  LuShoppingCart,
  LuMegaphone,
  LuTicketPercent,
  LuCreditCard,
} from 'react-icons/lu';
import { api, errorMessage, session, tryRefresh } from '../../lib/api';
import { Badge, Button, Card, cx, ErrorBox, Field, Input, Loading } from '../../components/ui';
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

const NAV: {
  to: string;
  label: string;
  icon: IconType;
  module: ModuleKey;
  perm: Permission;
}[] = [
  {
    to: '/',
    label: 'Dashboard',
    icon: LuLayoutDashboard,
    module: 'dashboard',
    perm: 'dashboard.read',
  },
  {
    to: '/members',
    label: 'Members',
    icon: LuUsersRound,
    module: 'members',
    perm: 'members.read',
  },
  {
    to: '/leads',
    label: 'Leads',
    icon: LuTarget,
    module: 'leads',
    perm: 'leads.read',
  },
  {
    to: '/attendance',
    label: 'Attendance',
    icon: LuScanLine,
    module: 'attendance',
    perm: 'attendance.read',
  },
  {
    to: '/classes',
    label: 'Classes',
    icon: LuCalendarDays,
    module: 'classes',
    perm: 'classes.manage',
  },
  {
    to: '/workouts',
    label: 'Workouts',
    icon: LuDumbbell,
    module: 'workouts',
    perm: 'coaching.manage',
  },
  {
    to: '/nutrition',
    label: 'Nutrition',
    icon: LuSalad,
    module: 'diet',
    perm: 'coaching.manage',
  },
  {
    to: '/invoices',
    label: 'Billing',
    icon: LuReceiptText,
    module: 'billing',
    perm: 'billing.read',
  },
  {
    to: '/online-payments',
    label: 'Payment review',
    icon: LuCreditCard,
    module: 'online_payments',
    perm: 'billing.read',
  },
  {
    to: '/expenses',
    label: 'Expenses',
    icon: LuWallet,
    module: 'expenses',
    perm: 'expenses.manage',
  },
  {
    to: '/pos',
    label: 'Point of sale',
    icon: LuShoppingCart,
    module: 'pos',
    perm: 'pos.sell',
  },
  {
    to: '/inventory',
    label: 'Inventory',
    icon: LuBoxes,
    module: 'inventory',
    perm: 'inventory.manage',
  },
  {
    to: '/plans',
    label: 'Plans',
    icon: LuClipboardList,
    module: 'memberships',
    perm: 'plans.manage',
  },
  {
    to: '/reports',
    label: 'Reports',
    icon: LuChartNoAxesCombined,
    module: 'reports',
    perm: 'reports.read',
  },
  {
    to: '/gst',
    label: 'GST register',
    icon: LuFileChartColumn,
    module: 'advanced_reports',
    perm: 'reports.read',
  },
  {
    to: '/retention',
    label: 'Retention',
    icon: LuUserRoundCheck,
    module: 'retention',
    perm: 'reports.read',
  },
  {
    to: '/feedback',
    label: 'Feedback',
    icon: LuMessageSquareText,
    module: 'feedback',
    perm: 'feedback.read',
  },
  {
    to: '/campaigns',
    label: 'Campaigns',
    icon: LuMegaphone,
    module: 'campaigns',
    perm: 'campaigns.manage',
  },
  {
    to: '/coupons',
    label: 'Coupons',
    icon: LuTicketPercent,
    module: 'coupons',
    perm: 'coupons.manage',
  },
  {
    to: '/staff',
    label: 'Staff',
    icon: LuContactRound,
    module: 'staff',
    perm: 'staff.manage',
  },
  {
    to: '/settings',
    label: 'Settings',
    icon: LuSettings,
    module: 'settings',
    perm: 'settings.manage',
  },
  {
    to: '/master-lists',
    label: 'Master lists',
    icon: LuList,
    module: 'settings',
    perm: 'members.read',
  },
];

function Shell() {
  const { me, can, has, logout } = useGym();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const suspended = me.tenant!.status === 'SUSPENDED';

  return (
    <div className="flex min-h-screen bg-[#f3f4ef]">
      <aside
        className={cx(
          'gym-rail no-print fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col bg-white shadow-sm ring-1 ring-slate-200 transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="border-b border-slate-100 p-4">
          <p className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <LuDumbbell aria-hidden className="size-5 shrink-0 text-brand-700" /> {me.tenant!.name}
          </p>
          <p className="text-xs text-slate-500">Gym code {me.tenant!.gymCode}</p>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2 text-sm" aria-label="Gym navigation">
          {NAV.filter((n) => can(n.perm) && me.modules[n.module] !== 'DISABLED').map(({ icon: Icon, ...n }) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                cx(
                  'flex items-center gap-2 rounded-lg px-3 py-2',
                  isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-600 hover:bg-slate-50',
                )
              }
            >
              <Icon aria-hidden className="size-4 shrink-0" />
              <span className="flex-1">{n.label}</span>
              {!has(n.module) && <Badge color="amber">soon</Badge>}
            </NavLink>
          ))}
          <NavLink
            to="/account"
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-50"
          >
            <LuUserRound aria-hidden className="size-4" />
            My account
          </NavLink>
        </nav>
        <div className="border-t border-slate-100 p-4 text-xs text-slate-500">
          <p className="font-medium text-slate-700">{me.identity.fullName}</p>
          <p>{me.user?.roleKey?.replace('_', ' ').toLowerCase()}</p>
          <div className="mt-2 flex gap-3">
            <a href={gymPath + '/kiosk'} target="_blank" className="underline">
              Kiosk screen
            </a>
            <button className="underline" onClick={logout}>
              Sign out
            </button>
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden" onClick={() => setOpen(false)} />}
      <div className="min-w-0 flex-1">
        <header className="no-print flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2 lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Menu" className="text-xl">
            <LuMenu aria-hidden />
          </button>
          <span className="font-semibold">{me.tenant!.name}</span>
        </header>
        {suspended && (
          <div className="bg-red-600 px-4 py-2 text-center text-sm text-white">
            This gym account is suspended – read-only mode. Contact GymOS support.
          </div>
        )}
        <main className="mx-auto max-w-7xl p-4 lg:p-6">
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
    return <Card className="mx-auto mt-10 max-w-md">Your role cannot open this screen.</Card>;
  }
  const state = me.modules[module];
  if (state === 'ENABLED') return <>{children}</>;
  return (
    <Card className="mx-auto mt-10 max-w-md text-center">
      {state === 'COMING_SOON' ? (
        <LuClock3 aria-hidden className="mx-auto size-7 text-slate-500" />
      ) : (
        <LuLockKeyhole aria-hidden className="mx-auto size-7 text-slate-500" />
      )}
      <p className="mt-2 font-semibold">{state === 'COMING_SOON' ? 'Coming soon' : 'Not in your plan'}</p>
      <p className="mt-1 text-sm text-slate-500">
        {state === 'COMING_SOON' ? 'We are building this feature.' : 'Upgrade your GymOS plan to unlock this module.'}
      </p>
    </Card>
  );
}

function StaffLogin({ slug, onLogin }: { slug: string; onLogin: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ accessToken: string }>('/admin/auth/sign-in', {
        email,
        password,
      });
      session.set(r.accessToken);
      await onLogin();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="gym-login flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm border-t-4 border-lime-400">
        <LuDumbbell aria-hidden className="size-7 text-brand-700" />
        <h1 className="mt-1 text-lg font-semibold">Sign in to {slug}</h1>
        <p className="mb-4 text-sm text-slate-500">Owner and staff login</p>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Mobile number or email">
            <Input autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          {error && <ErrorBox error={error} />}
          <Button type="submit" loading={busy} className="w-full">
            Sign in
          </Button>
          <a href={gymPath + '/admin/forgot-password'} className="block text-center text-sm text-brand-700 underline">
            Forgot password?
          </a>
        </form>
        <a
          href={gymPath ? gymPath + '/' : '/member-app/'}
          className="mt-4 block border-t border-slate-200 pt-3 text-center text-sm text-brand-700 underline"
        >
          Open member portal
        </a>
      </Card>
    </main>
  );
}
