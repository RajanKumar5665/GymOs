import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
  {
    variants: {
      color: {
        green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
        amber: 'border-amber-200 bg-amber-50 text-amber-800',
        red: 'border-red-200 bg-red-50 text-red-700',
        blue: 'border-sky-200 bg-sky-50 text-sky-800',
        purple: 'border-violet-200 bg-violet-50 text-violet-800',
        slate: 'border-transparent bg-secondary text-secondary-foreground',
      },
    },
    defaultVariants: { color: 'slate' },
  },
);

export type BadgeColor = NonNullable<VariantProps<typeof badgeVariants>['color']>;

export function Badge({ className, color, ...props }: Omit<ComponentProps<'span'>, 'color'> & { color?: BadgeColor }) {
  return <span data-slot="badge" className={cn(badgeVariants({ color }), className)} {...props} />;
}
