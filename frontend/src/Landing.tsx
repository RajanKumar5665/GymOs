import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LuArrowRight, LuBuilding2, LuCircleUserRound, LuDumbbell, LuQrCode, LuReceiptText, LuShieldCheck } from 'react-icons/lu';
import { gymPath } from './lib/gym-path';
import { Button, Input } from './components/ui';
import { api } from './lib/api';

export default function Landing() {
  const [slug, setSlug] = useState('');
  const [error, setError] = useState('');
  const { hostname, port, pathname } = window.location;
  const local = hostname === 'localhost';
  const { data: domain } = useQuery({
    queryKey: ['public-domain'],
    queryFn: () => api.get<{ baseDomain: string }>('/public/config'),
  });
  const gym = useQuery({
    queryKey: ['public-gym'],
    queryFn: () => api.get<{ name: string; gymCode: string } | null>('/public/gym'),
    retry: false,
  });

  if (pathname === '/embed' && !gym.data) {
    return <main className="p-6 text-sm text-slate-600">{gym.isLoading ? 'Loading gym…' : 'Gym information is unavailable.'}</main>;
  }

  const baseHost = local ? 'localhost' + (port ? ':' + port : '') : domain?.baseDomain;

  return (
    <main className="min-h-screen bg-[#f4f6f2] px-4 py-6 text-[#14251c] sm:px-8 sm:py-10">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8 flex items-center justify-between gap-4 sm:mb-12">
          <div className="flex items-center gap-3">
            <span
              className="grid size-10 place-items-center rounded-2xl bg-[#122019] text-[#c5f36b] shadow-sm"
              aria-hidden="true"
            >
              <LuDumbbell className="size-5" />
            </span>
            <div>
              <span className="text-lg font-extrabold tracking-tight text-slate-900">GymOS</span>
              <span className="ml-2 hidden rounded-full bg-[#e2f8cb] px-2.5 py-0.5 text-[11px] font-bold text-[#132010] sm:inline-block">
                SaaS Platform
              </span>
            </div>
          </div>
          {gym.data && (
            <span className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">
              Code <span className="font-mono font-bold text-slate-900">{gym.data.gymCode}</span>
            </span>
          )}
        </header>

        <div className="grid overflow-hidden rounded-3xl bg-white shadow-[0_20px_50px_rgb(15,23,19,0.08)] ring-1 ring-slate-200/80 lg:grid-cols-[1.15fr_1fr]">
          <section className="relative flex min-h-80 flex-col justify-between gap-8 overflow-hidden bg-[#111c16] px-7 py-10 text-white sm:p-12 lg:p-14">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-[#c5f36b]/15 blur-3xl"
            />
            <div className="relative space-y-4">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold tracking-wide text-[#c5f36b]">
                <LuShieldCheck className="size-3.5" aria-hidden />
                {gym.data ? 'Verified Gym Portal' : 'Built for modern Indian gyms'}
              </span>
              <h1 className="max-w-lg text-3xl font-extrabold tracking-tight text-white sm:text-5xl sm:leading-[1.1]">
                {gym.data?.name ?? 'Run every gym floor from one place.'}
              </h1>
              {!gym.data && (
                <p className="max-w-md text-base leading-relaxed text-slate-300">
                  Memberships, GST-ready invoicing, dynamic QR attendance, and a dedicated member companion app.
                </p>
              )}
            </div>

            {!gym.data && (
              <div className="relative grid gap-2.5 pt-2 sm:grid-cols-3">
                {[
                  { icon: LuQrCode, label: 'Signed QR check-in' },
                  { icon: LuReceiptText, label: 'GST billing & dues' },
                  { icon: LuBuilding2, label: 'Multi-tenant isolation' },
                ].map(({ icon: Icon, label }) => (
                  <div
                    key={label}
                    className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-xs font-medium text-slate-200"
                  >
                    <Icon className="size-4 shrink-0 text-[#c5f36b]" aria-hidden />
                    <span>{label}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="flex flex-col justify-center gap-6 bg-white px-7 py-10 sm:px-12">
            {pathname !== '/embed' && (
              <div className="rounded-2xl border border-slate-200/90 bg-slate-50/70 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">Member portal</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      View your active pass, invoices, workouts, and scan in at the entrance.
                    </p>
                  </div>
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e2f8cb] text-[#176749]">
                    <LuCircleUserRound aria-hidden className="size-5" />
                  </span>
                </div>
                <a
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#176749] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#12523a]"
                  href={gym.data ? '/member-app/?gym=' + gym.data.gymCode : '/member-app/'}
                >
                  Open member portal
                  <LuArrowRight aria-hidden className="size-4" />
                </a>
              </div>
            )}

            {gym.data ? (
              <div className="rounded-2xl border border-slate-200/90 p-5">
                <h2 className="text-lg font-bold text-slate-900">Owner &amp; staff access</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Manage members, plans, billing, and entrance kiosks for {gym.data.name}.
                </p>
                <a
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#111c16] px-4 py-2.5 text-sm font-semibold text-[#c5f36b] transition hover:bg-[#1b2b22]"
                  href={gymPath + '/admin'}
                >
                  Sign in to {gym.data.name}
                  <LuArrowRight aria-hidden className="size-4" />
                </a>
              </div>
            ) : (
              <>
                {(local || (domain && !domain.baseDomain.endsWith('.vercel.app'))) && (
                  <form
                    className="rounded-2xl border border-slate-200/90 p-5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const gymSlug = slug.trim().toLowerCase();
                      if (!/^[a-z][a-z0-9-]{2,30}[a-z0-9]$/.test(gymSlug)) {
                        setError('Enter a valid gym subdomain, for example ironclub.');
                        return;
                      }
                      if (baseHost) {
                        window.location.assign((local ? 'http://' : 'https://') + gymSlug + '.' + baseHost + '/admin');
                      }
                    }}
                  >
                    <label className="block text-lg font-bold text-slate-900" htmlFor="gym-subdomain">
                      Gym staff portal
                    </label>
                    <p className="mt-1 text-sm text-slate-600">Enter your gym subdomain to open your management console.</p>
                    <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                      <div className="relative flex-1">
                        <Input
                          id="gym-subdomain"
                          value={slug}
                          onChange={(event) => {
                            setSlug(event.target.value);
                            setError('');
                          }}
                          placeholder="e.g. ironclub"
                          className="pr-24"
                        />
                        {domain?.baseDomain && (
                          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs font-medium text-slate-400">
                            .{domain.baseDomain}
                          </span>
                        )}
                      </div>
                      <Button type="submit" className="shrink-0">
                        Open portal
                      </Button>
                    </div>
                    {error && (
                      <p role="alert" className="mt-2 text-xs font-medium text-red-700">
                        {error}
                      </p>
                    )}
                  </form>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
