import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router';
import type { VendorMe } from '@gymos/shared';
import {
  LuBuilding2,
  LuCirclePlus,
  LuClipboardList,
  LuDumbbell,
  LuEye,
  LuEyeOff,
  LuLayoutDashboard,
  LuListTree,
  LuLogOut,
  LuShieldCheck,
} from 'react-icons/lu';
import { api, ApiError, errorMessage, session, tryRefresh } from '../../lib/api';
import { Button, Card, cx, ErrorBox, Field, Input, Loading } from '../../components/ui';
import { AuditPage, CreateTenantPage, TenantDetailPage, TenantsPage } from './pages';
import { VendorDashboard } from './VendorDashboard';
import '../gym/pages/floor.css';
import { MasterListsPage } from '../../components/MasterListsPage';

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

export default function VendorApp() {
  const cache = useQueryClient();
  const [me, setMe] = useState<VendorMe | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    session.configure('vendor', () => {
      cache.clear();
      setMe(null);
    });
    (async () => {
      if (await tryRefresh()) setMe(await api.get<VendorMe>('/platform/auth/me').catch(() => null));
      setBooting(false);
    })();
  }, [cache]);

  if (booting) return <Loading />;
  if (!me) return <VendorLogin onLogin={setMe} />;

  const signOut = async () => {
    await api.post('/platform/auth/sign-out').catch(() => undefined);
    session.set(null);
    cache.clear();
    setMe(null);
  };

  return (
    <BrowserRouter basename={location.pathname.startsWith('/vendor-console') ? '/vendor-console' : '/'}>
      <div className="flex min-h-screen flex-col bg-[#F3F2F6] lg:flex-row">
        <aside className="gym-rail vendor-rail no-print shrink-0 lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:flex-col">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-4">
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 text-[#D8FF3A]">
                <LuDumbbell aria-hidden className="size-4" />
              </span>
              <div>
                <p className="text-[15px] font-bold tracking-tight text-white">GymOS Vendor</p>
                <p className="text-[11px] text-slate-400">Operator Console</p>
              </div>
            </div>
            <button
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 lg:hidden"
              onClick={signOut}
            >
              <LuLogOut aria-hidden className="size-3.5" />
              Sign out
            </button>
          </div>

          <nav className="flex flex-1 gap-1 overflow-x-auto px-3 py-3 text-sm lg:flex-col lg:overflow-y-auto" aria-label="Vendor navigation">
            {[
              { to: '/', label: 'Dashboard', icon: LuLayoutDashboard },
              { to: '/gyms', label: 'Gyms', icon: LuBuilding2 },
              { to: '/gyms/new', label: 'Create gym', icon: LuCirclePlus },
              { to: '/audit', label: 'Audit log', icon: LuClipboardList },
              { to: '/master-templates', label: 'Master templates', icon: LuListTree },
            ]
              .filter((item) => item.to !== '/gyms/new' || me.role !== 'FINANCE')
              .map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={to === '/'}
                  className={({ isActive }) =>
                    cx(
                      'flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium',
                      isActive && 'font-bold',
                    )
                  }
                >
                  <Icon aria-hidden className="size-4 shrink-0" />
                  <span>{label}</span>
                </NavLink>
              ))}
          </nav>

          <div className="vendor-user hidden border-t p-3.5 text-xs lg:block">
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/10 font-bold text-[#D8FF3A]">
                {initials(me.fullName)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-white">{me.fullName}</p>
                <p className="truncate text-[11px] capitalize text-slate-400">
                  {me.role.replace('_', ' ').toLowerCase()}
                </p>
              </div>
            </div>
            <button
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium text-slate-200 transition hover:bg-white/10"
              onClick={signOut}
            >
              <LuLogOut aria-hidden className="size-3.5" /> Sign out
            </button>
          </div>
        </aside>

        <main className="mx-auto w-full min-w-0 max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          <Routes>
            <Route path="/" element={<VendorDashboard canCreate={me.role !== 'FINANCE'} />} />
            <Route path="/gyms" element={<TenantsPage canCreate={me.role !== 'FINANCE'} />} />
            <Route
              path="/gyms/new"
              element={
                me.role === 'FINANCE' ? <ErrorBox error="Your role cannot onboard gyms." /> : <CreateTenantPage />
              }
            />
            <Route path="/gyms/:id" element={<TenantDetailPage role={me.role} />} />
            <Route
              path="/master-templates"
              element={<MasterListsPage platform editable={me.role === 'SUPER_ADMIN'} />}
            />
            <Route path="/audit" element={<AuditPage />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}

function VendorLogin({ onLogin }: { onLogin: (me: VendorMe) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ accessToken: string }>('/platform/auth/sign-in', {
        email,
        password,
        ...(totp ? { totp } : {}),
      });
      session.set(r.accessToken);
      onLogin(await api.get<VendorMe>('/platform/auth/me'));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'MFA_REQUIRED') setNeedTotp(true);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="gym-login flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md border-t-4 border-t-[#D8FF3A] shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#1D1E25] text-[#D8FF3A]">
            <LuShieldCheck aria-hidden className="size-5" />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-brand-600">Platform Administration</p>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">GymOS Operator Console</h1>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Mobile number or email">
            <Input
              autoComplete="username"
              placeholder="operator@gymos.in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </Field>
          <Field label="Password">
            <div className="relative">
              <Input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                className="pr-10"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                {showPassword ? <LuEyeOff className="size-4" /> : <LuEye className="size-4" />}
              </button>
            </div>
          </Field>
          {needTotp && (
            <Field label="Authenticator code" hint="Enter the 6-digit code from your authenticator app.">
              <Input
                inputMode="numeric"
                maxLength={6}
                className="font-mono text-base tracking-[0.35em]"
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))}
                autoFocus
              />
            </Field>
          )}
          {error && <ErrorBox error={error} />}
          <Button type="submit" size="lg" loading={busy} className="w-full">
            Sign in
          </Button>
        </form>
      </Card>
    </main>
  );
}
