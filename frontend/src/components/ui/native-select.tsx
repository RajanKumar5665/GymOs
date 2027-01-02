import type { ComponentProps } from 'react';
import { LuChevronDown } from 'react-icons/lu';
import { cn } from '@/lib/utils';
import { controlClass } from './input';

/** shadcn native select: keeps the phone picker and react-hook-form registration. */
export function NativeSelect({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <span data-slot="native-select-wrapper" className={cn('relative block w-full', className)}>
      <select data-slot="native-select" className={cn(controlClass, 'h-9 appearance-none py-1 pr-8')} {...props}>
        {children}
      </select>
      <LuChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
}
