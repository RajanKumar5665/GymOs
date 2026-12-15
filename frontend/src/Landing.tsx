import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LuCircleUserRound } from 'react-icons/lu';
import { Button, Input } from './components/ui';
import { api } from './lib/api';

export default function Landing() {
  const [slug, setSlug] = useState('');
  const [error, setError] = useState('');
  const { hostname, port, pathname } = window.location;
  const local = hostname === 'localhost';
  const { data: domain } = useQuery({
    queryKey: ['public-domain'],
    queryFn: () => api.get<{ baseDomain: string; vendorOrigin: string }>('/public/config'),
  });
  const gym = useQuery({
    queryKey: ['public-gym'],
    queryFn: () => api.get<{ name: string } | null>('/public/gym'),
    retry: false,
  });
  const vendorUrl = local
    ? new URL('/vendor-console', 'http://vendor.localhost' + (port ? ':' + port : '')).href
    : domain ? new URL('/vendor-console', domain.vendorOrigin).href : '/vendor-console';

  if (pathname === '/embed' && !gym.data) {
    return <main className="p-6">{gym.isLoading ? 'Loading gym…' : 'Gym information is unavailable.'}</main>;
  }

  return (
    <main className="min-h-screen bg-[#edf3ee] px-5 py-8 text-[#14251c] sm:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="mb-10 flex items-center gap-3 text-lg font-black tracking-tight sm:mb-16">
          <span
            className="grid size-9 place-items-center rounded-xl bg-[#176749] text-sm text-white"
            aria-hidden="true"
          >
            G
          </span>
          GymOS
        </header>
        <div className="grid overflow-hidden rounded-[2rem] bg-white shadow-sm lg:grid-cols-[1.15fr_1fr]">
          <section className="flex min-h-72 flex-col justify-center gap-5 bg-[#122e23] px-7 py-12 text-white sm:p-14">
            <h1 className="max-w-lg text-4xl font-black tracking-tight sm:text-6xl">
              {gym.data?.name ?? 'Gym management for Indian gyms'}
            </h1>
            {!gym.data && (
              <p className="max-w-md text-base leading-relaxed text-[#b4efcc]">
                Manage memberships, GST billing and QR check-ins in one place.
              </p>
            )}
          </section>
          <section className="flex flex-col justify-center gap-7 px-7 py-10 sm:px-12">
            {pathname !== '/embed' && (
              <div>
                <h2 className="text-xl font-bold">Member portal</h2>
                <p className="mt-1 text-sm text-slate-600">Access your membership, invoices and QR check-in.</p>
                <a
                  className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#176749] px-4 py-2 text-sm font-semibold text-white hover:bg-[#122e23]"
                  href="/member-app/"
                >
                  <LuCircleUserRound aria-hidden className="size-4" /> Open member portal
                </a>
              </div>
            )}
            {gym.data ? (
              <div>
                <h2 className="text-xl font-bold">Staff access</h2>
                <a
                  className="mt-3 inline-block font-semibold text-brand-700 underline underline-offset-4"
                  href="/admin"
                >
                  Sign in to {gym.data.name}
                </a>
              </div>
            ) : (
              <>
                <div>
                  <h2 className="text-xl font-bold">Vendor console</h2>
                  <p className="mt-1 text-sm text-slate-600">Manage gyms, plans and access.</p>
                  <a
                    className="mt-3 inline-block font-semibold text-brand-700 underline underline-offset-4"
                    href={vendorUrl}
                  >
                    Open vendor console
                  </a>
                </div>
                {(local || domain) && (
                  <form
                    className="space-y-3 border-t border-slate-200 pt-6"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const gymSlug = slug.trim().toLowerCase();
                      if (!/^[a-z][a-z0-9-]{2,30}[a-z0-9]$/.test(gymSlug)) {
                        setError('Enter a valid gym subdomain, for example ironclub.');
                        return;
                      }
                      const base = local ? 'localhost' + (port ? ':' + port : '') : domain?.baseDomain;
                      if (base)
                        window.location.assign((local ? 'http://' : 'https://') + gymSlug + '.' + base + '/admin');
                    }}
                  >
                    <label className="block text-xl font-bold" htmlFor="gym-subdomain">
                      Gym staff portal
                    </label>
                    <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                      <Input
                        id="gym-subdomain"
                        value={slug}
                        onChange={(event) => {
                          setSlug(event.target.value);
                          setError('');
                        }}
                        placeholder="Gym subdomain"
                      />
                      <Button type="submit">Open portal</Button>
                    </div>
                    {error && (
                      <p role="alert" className="text-sm text-red-800">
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
