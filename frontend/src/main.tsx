import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from './lib/api';
import { useQuery } from '@tanstack/react-query';
import { api } from './lib/api';
import { Loading } from './components/ui';
import './index.css';
import { portalPath } from './lib/gym-path';

const VendorApp = lazy(() => import('./features/vendor/VendorApp'));
const GymApp = lazy(() => import('./features/gym/GymApp'));
const Landing = lazy(() => import('./Landing'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      // Don't retry business errors (403/404/422) – only network/5xx.
      retry: (count, err) => count < 2 && !(err instanceof ApiError && err.status < 500),
    },
  },
});

function Portal() {
  const { data, isLoading } = useQuery({
    queryKey: ['portal'],
    queryFn: () =>
      api.get<{ operator: boolean; gym: string | null; base: boolean; configured: boolean }>('/public/portal'),
    retry: false,
  });
  const path = portalPath;
  if (isLoading) return <Loading />;
  if (data) {
    if (/^\/vendor-console(?:\/|$)/.test(path) && data.operator) return <VendorApp />;
    if (/^\/(admin|invite|kiosk)(?:\/|$)/.test(path) && data.gym) return <GymApp slug={data.gym} />;
    if (path === '/' && data.operator && !data.base) {
      window.location.replace('/vendor-console');
      return <Loading />;
    }
    if ((path === '/' && (data.base || data.gym)) || (path === '/embed' && data.gym)) return <Landing />;
  }
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 p-6 text-white">
      <section className="max-w-md">
        <p className="font-bold uppercase tracking-widest text-lime-300">GymOS</p>
        <h1 className="my-4 text-3xl font-black">{data ? 'This portal is unavailable here' : 'Unable to connect'}</h1>
        <p>
          {data
            ? 'Open the exact website address supplied by your gym or operator.'
            : 'Check your connection and try again.'}
        </p>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Suspense fallback={<Loading />}>
        <Portal />
      </Suspense>
    </QueryClientProvider>
  </StrictMode>,
);
