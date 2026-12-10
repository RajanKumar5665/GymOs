import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError } from './lib/api';
import { detectSurface } from './lib/format';
import { Loading } from './components/ui';
import './index.css';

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

const surface = detectSurface();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Suspense fallback={<Loading />}>
        {surface.kind === 'vendor' ? (
          <VendorApp />
        ) : surface.kind === 'gym' ? (
          <GymApp slug={surface.slug} />
        ) : (
          <Landing />
        )}
      </Suspense>
    </QueryClientProvider>
  </StrictMode>,
);
