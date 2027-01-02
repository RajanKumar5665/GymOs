/** App-level API over the shadcn/ui components in this folder. Feature code imports from here. */
import { useState, type ComponentProps, type ReactNode } from 'react';
import { LuCircleAlert, LuEye, LuEyeOff, LuInbox, LuLoaderCircle } from 'react-icons/lu';
import { cn } from '@/lib/utils';
import { Alert } from './alert';
import { Badge, type BadgeColor } from './badge';
import { Button as BaseButton } from './button';
import { Card as BaseCard, CardAction, CardContent, CardHeader, CardTitle } from './card';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { Input } from './input';
import { Label } from './label';
import { NativeSelect } from './native-select';
import { Table as BaseTable, TableBody, TableCell, TableHead, TableHeader } from './table';
import { TabsList, TabsRoot, TabsTrigger } from './tabs';
import { Textarea } from './textarea';

export { cn as cx, Badge, Input, NativeSelect as Select, Textarea, TableCell as Td };

const VARIANTS = { primary: 'default', secondary: 'outline', danger: 'destructive', ghost: 'ghost' } as const;
const SIZES = { sm: 'sm', md: 'default', lg: 'lg' } as const;

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  disabled,
  children,
  ...rest
}: Omit<ComponentProps<'button'>, 'size'> & {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  loading?: boolean;
}) {
  return (
    <BaseButton {...rest} variant={VARIANTS[variant]} size={SIZES[size]} disabled={disabled || loading}>
      {loading && <Spinner className="size-4" />}
      {children}
    </BaseButton>
  );
}

export function Spinner({ className = 'size-5' }: { className?: string }) {
  return <LuLoaderCircle role="status" aria-label="Loading" className={cn('animate-spin', className)} />;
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
    <Label className="block">
      <span className="mb-2 block">{label}</span>
      {children}
      {(error || hint) && (
        <span
          className={cn(
            'mt-1.5 block text-xs leading-normal font-normal',
            error ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {error ?? hint}
        </span>
      )}
    </Label>
  );
}

export function PasswordInput({ className, ...rest }: Omit<ComponentProps<'input'>, 'type'>) {
  const [visible, setVisible] = useState(false);
  return (
    <span className="relative block">
      <Input {...rest} type={visible ? 'text' : 'password'} className={cn('pr-10', className)} />
      <button
        type="button"
        aria-label={visible ? 'Hide password' : 'Show password'}
        onClick={() => setVisible((v) => !v)}
        className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-sm p-1.5 text-muted-foreground hover:text-foreground"
      >
        {visible ? <LuEyeOff aria-hidden className="size-4" /> : <LuEye aria-hidden className="size-4" />}
      </button>
    </span>
  );
}

/** Ten-digit Indian mobile number. The API adds the country code. */
export function MobileInput({
  value,
  onChange,
  className,
  ...rest
}: Omit<ComponentProps<'input'>, 'type' | 'value' | 'onChange'> & { value: string; onChange: (v: string) => void }) {
  return (
    <span className="relative block">
      <span aria-hidden className="absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">
        +91
      </span>
      <Input
        {...rest}
        type="tel"
        inputMode="numeric"
        pattern="[6-9][0-9]{9}"
        title="Enter a 10-digit mobile number"
        placeholder="98765 43210"
        className={cn('pl-12', className)}
        value={value}
        onChange={(e) => onChange(tenDigits(e.target.value))}
      />
    </span>
  );
}

/** Drops spaces and a pasted +91 or leading 0. */
export const tenDigits = (value: string) => {
  const digits = value.replace(/\D/g, '');
  return (digits.length > 10 ? digits.replace(/^(?:0?91|0)/, '') : digits).slice(0, 10);
};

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
    <BaseCard className={className}>
      {(title || actions) && (
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardAction>{actions}</CardAction>
        </CardHeader>
      )}
      <CardContent>{children}</CardContent>
    </BaseCard>
  );
}

/** Colour for any status string used in the app. */
export function statusColor(s: string | null | undefined): BadgeColor {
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
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent aria-describedby={undefined} className={wide ? 'max-w-2xl' : 'max-w-md'}>
        <DialogTitle>{title}</DialogTitle>
        <div className="min-w-0">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: boolean }) {
  return (
    <div className="overflow-hidden rounded-md border">
      <BaseTable>
        <TableHeader>
          <tr>
            {head.map((h, i) => (
              <TableHead key={i}>{h}</TableHead>
            ))}
          </tr>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </BaseTable>
      {empty && (
        <div className="flex flex-col items-center gap-1.5 py-12 text-sm text-muted-foreground">
          <LuInbox aria-hidden className="size-6" />
          Nothing here yet.
        </div>
      )}
    </div>
  );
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
  const color = { slate: '', green: '', amber: 'text-amber-700', red: 'text-destructive' }[tone];
  return (
    <BaseCard className="gap-1 p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={cn('text-2xl font-semibold tracking-tight tabular-nums', color)}>{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </BaseCard>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground ">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Alert variant="destructive">
      <LuCircleAlert aria-hidden />
      <span>{error instanceof Error ? error.message : String(error)}</span>
    </Alert>
  );
}

export function Loading() {
  return (
    <div className="flex items-center justify-center py-16 text-muted-foreground">
      <Spinner className="size-6" />
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed px-6 py-12 text-center">
      <LuInbox aria-hidden className="mx-auto mb-2 size-6 text-muted-foreground" />
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1.5 text-sm text-muted-foreground">{children}</div>}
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
    <TabsRoot value={value} onValueChange={(v) => onChange(v as T)} className="mb-5">
      <TabsList>
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value}>
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </TabsRoot>
  );
}
