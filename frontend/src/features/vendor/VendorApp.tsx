import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router';
import type { VendorMe } from '@gymos/shared';
import {
  LuBuilding2,
  LuCirclePlus,
  LuClipboardList,
  LuDumbbell,
  LuLayoutDashboard,
  LuListTree,
  LuLogOut,
} from 'react-icons/lu';
import { api, ApiError, errorMessage, session, tryRefresh } from '../../lib/api';
import { Button, Card, cx, ErrorBox, Field, Input, Loading } from '../../components/ui';
import { AuditPage, CreateTenantPage, TenantDetailPage, TenantsPage } from './pages';
import { VendorDashboard } from './VendorDashboard';
import '../gym/pages/floor.css';
import { MasterListsPage } from '../../components/MasterListsPage';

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

  return (
    <BrowserRouter basename={location.pathname.startsWith('/vendor-console') ? '/vendor-console' : '/'}>
      <div className="flex min-h-screen flex-col bg-[#f3f4ef] lg:flex-row">
        <aside className="gym-rail vendor-rail no-print shrink-0 p-4 lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-60 lg:flex-col">
          <p className="mb-4 flex items-center gap-2 text-lg font-bold text-white lg:mb-6">
            <LuDumbbell aria-hidden className="size-5 text-lime-300" /> GymOS Vendor
          </p>
          <nav className="flex flex-wrap gap-1 text-sm lg:flex-col" aria-label="Vendor navigation">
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
                  end
                  className={({ isActive }) =>
                    cx(
                      'flex items-center gap-2 rounded-md px-3 py-2',
                      isActive ? 'bg-slate-800 text-white' : 'hover:bg-slate-800',
                    )
                  }
                >
                  <Icon aria-hidden className="size-4 shrink-0" /> {label}
                </NavLink>
              ))}
          </nav>
          <div className="vendor-user mt-4 border-t pt-4 text-xs lg:mt-auto">
            <p className="text-slate-400">{me.fullName}</p>
            <p className="text-slate-500">{me.role.replace('_', ' ').toLowerCase()}</p>
            <button
              className="mt-2 inline-flex items-center gap-1.5 text-slate-400 hover:text-white"
              onClick={async () => {
                await api.post('/platform/auth/sign-out').catch(() => undefined);
                session.set(null);
                cache.clear();
                setMe(null);
              }}
            >
              <LuLogOut aria-hidden className="size-4" /> Sign out
            </button>
          </div>
        </aside>
        <main className="mx-auto w-full min-w-0 max-w-7xl flex-1 p-4 sm:p-6">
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
      <Card className="w-full max-w-sm border-t-4 border-lime-400">
        <h1 className="mb-1 text-lg font-semibold">GymOS Operator Console</h1>
        <p className="mb-4 text-sm text-slate-500">Platform administrators only.</p>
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
          {needTotp && (
            <Field label="Authenticator code">
              <Input
                inputMode="numeric"
                maxLength={6}
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))}
                autoFocus
              />
            </Field>
          )}
          {error && <ErrorBox error={error} />}
          <Button type="submit" loading={busy} className="w-full">
            Sign in
          </Button>
        </form>
      </Card>
    </main>
  );
}
