/** Small design-system primitives (Tailwind). Feature code composes these – no ad-hoc styling of basics. */
import {
  forwardRef,
  useEffect,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { LuCircleAlert, LuInbox, LuX } from 'react-icons/lu';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-brand-600 text-white shadow-xs hover:bg-brand-700 active:scale-[0.99] disabled:bg-brand-600/50',
  secondary:
    'bg-white text-slate-700 shadow-2xs ring-1 ring-slate-300/90 hover:bg-slate-50 hover:text-slate-900 active:scale-[0.99] disabled:bg-slate-50 disabled:text-slate-400',
  danger: 'bg-red-600 text-white shadow-xs hover:bg-red-700 active:scale-[0.99] disabled:bg-red-600/50',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const sizes = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2.5 text-sm',
    lg: 'px-5 py-3 text-sm',
  }[size];
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed',
        sizes,
        VARIANTS[variant],
        className,
      )}
    >
      {loading && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  );
}

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <span
      className={cx('inline-block animate-spin rounded-full border-2 border-current border-r-transparent', className)}
      aria-label="Loading"
    />
  );
}

export function Field({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold tracking-wide text-slate-700">{label}</span>
      {children}
      {error ? (
        <span className="mt-1.5 block text-xs font-medium text-red-600">{error}</span>
      ) : hint ? (
        <span className="mt-1.5 block text-xs text-slate-500">{hint}</span>
      ) : null}
    </label>
  );
}

const inputCls =
  'block w-full rounded-xl border-0 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-2xs ring-1 ring-slate-300/90 transition placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600 disabled:bg-slate-100 disabled:text-slate-500';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref,
) {
  return <input ref={ref} {...rest} className={cx(inputCls, className)} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...rest },
  ref,
) {
  return (
    <select ref={ref} {...rest} className={cx(inputCls, className)}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} {...rest} className={cx(inputCls, 'min-h-24', className)} />;
});

export function Card({
  title,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cx(
        'rounded-2xl bg-white shadow-[0_1px_3px_rgba(15,23,19,0.05),0_1px_2px_rgba(15,23,19,0.03)] ring-1 ring-slate-200/85',
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
          <h2 className="text-[15px] font-bold tracking-tight text-slate-900">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

const BADGE: Record<string, string> = {
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/25',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  blue: 'bg-sky-50 text-sky-800 ring-sky-600/20',
  slate: 'bg-slate-100 text-slate-700 ring-slate-500/20',
  purple: 'bg-violet-50 text-violet-800 ring-violet-600/20',
};

export function Badge({ color = 'slate', children }: { color?: keyof typeof BADGE; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ring-1 ring-inset whitespace-nowrap',
        BADGE[color],
      )}
    >
      {children}
    </span>
  );
}

/** Colour for any status string used in the app. */
export function statusColor(s: string | null | undefined): keyof typeof BADGE {
  switch (s) {
    case 'ACTIVE':
    case 'PAID':
    case 'ALLOWED':
    case 'WON':
    case 'ENABLED':
    case 'SUCCEEDED':
      return 'green';
    case 'TRIAL':
    case 'UPCOMING':
    case 'CONTACTED':
    case 'NEW':
      return 'blue';
    case 'PARTIALLY_PAID':
    case 'ISSUED':
    case 'FROZEN':
    case 'ALLOWED_WITH_WARNING':
    case 'PENDING_APPROVAL':
    case 'PAST_DUE':
    case 'COMING_SOON':
    case 'PROVISIONING':
      return 'amber';
    case 'EXPIRED':
    case 'CANCELLED':
    case 'VOID':
    case 'LOST':
    case 'SUSPENDED':
    case 'FAILED':
    case 'PROVISIONING_FAILED':
      return 'red';
    case 'TRIAL_PASS':
      return 'purple';
    default:
      return s?.startsWith('DENIED') ? 'red' : 'slate';
  }
}

export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return null;
  const formatted = status.replace(/_/g, ' ').toLowerCase();
  return <Badge color={statusColor(status)}>{formatted.charAt(0).toUpperCase() + formatted.slice(1)}</Badge>;
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 pt-[7vh] backdrop-blur-xs"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          'w-full overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10',
          wide ? 'max-w-2xl' : 'max-w-md',
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-5 py-4">
          <h2 className="text-base font-bold tracking-tight text-slate-900">{title}</h2>
          <button
            onClick={onClose}
            className="grid size-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
            aria-label="Close"
          >
            <LuX className="size-4" aria-hidden />
          </button>
        </header>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200/80">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50/90">
          <tr className="border-b border-slate-200 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {head.map((h, i) => (
              <th key={i} className="px-3.5 py-2.5 whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 bg-white">{children}</tbody>
      </table>
      {empty && (
        <div className="flex flex-col items-center justify-center gap-1.5 bg-white py-12 text-center">
          <LuInbox className="size-6 text-slate-300" aria-hidden />
          <p className="text-sm font-medium text-slate-500">Nothing here yet.</p>
        </div>
      )}
    </div>
  );
}

export function Td({ children, className }: { children: ReactNode; className?: string }) {
  return <td className={cx('px-3.5 py-3 align-middle text-slate-700', className)}>{children}</td>;
}

export function StatCard({
  label,
  value,
  hint,
  tone = 'slate',
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'slate' | 'green' | 'amber' | 'red';
}) {
  const accent = {
    slate: 'ring-slate-200/90',
    green: 'ring-slate-200/90 border-l-4 border-l-brand-600',
    amber: 'ring-amber-200/80 border-l-4 border-l-amber-500',
    red: 'ring-red-200/80 border-l-4 border-l-red-500',
  }[tone];
  return (
    <div className={cx('rounded-2xl bg-white p-4 shadow-xs ring-1', accent)}>
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-slate-900 tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-[26px]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800 ring-1 ring-red-200/90"
    >
      <LuCircleAlert className="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden />
      <span>{msg}</span>
    </div>
  );
}

export function Loading() {
  return (
    <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-brand-600">
      <Spinner className="h-7 w-7" />
      <span className="text-xs font-medium text-slate-500">Loading…</span>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300/90 bg-slate-50/50 px-6 py-12 text-center">
      <LuInbox className="mx-auto mb-2 size-7 text-slate-400" aria-hidden />
      <p className="font-semibold text-slate-800">{title}</p>
      {children && <div className="mt-1.5 text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: { value: T; label: ReactNode }[];
}) {
  return (
    <div className="mb-5 flex flex-wrap gap-1.5 rounded-xl bg-slate-100/90 p-1 ring-1 ring-slate-200/70">
      {tabs.map((t) => (
        <button
          key={t.value}
          onClick={() => onChange(t.value)}
          className={cx(
            'rounded-lg px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm',
            value === t.value
              ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
              : 'text-slate-600 hover:text-slate-900',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
