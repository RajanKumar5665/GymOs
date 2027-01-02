import type { ReactNode } from 'react';
import { LuDumbbell } from 'react-icons/lu';
import { Card } from '../../components/ui';
import './pages/floor.css';

/** Frame shared by staff sign-in, invitation and password pages. */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <main className="gym-login flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm shadow-2xl">
        <span className="mb-4 grid size-10 place-items-center rounded-lg bg-[#1D1E25] text-[#D8FF3A]">
          <LuDumbbell aria-hidden className="size-5" />
        </span>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>}
        {children && <div className="mt-5">{children}</div>}
      </Card>
    </main>
  );
}
