import { formatINR } from '@gymos/shared';

export { formatINR };

const dateFmt = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

/** 'YYYY-MM-DD' → '05 Dec 2026' (parsed as a calendar date, no timezone shift). */
export function formatDate(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-').map(Number) as [number, number, number];
  return dateFmt.format(new Date(y, m - 1, day));
}

export const formatDateTime = (iso: string | null | undefined) => (iso ? dateTimeFmt.format(new Date(iso)) : '—');
export const formatTime = (iso: string | null | undefined) => (iso ? timeFmt.format(new Date(iso)) : '—');

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function daysFromToday(d: string): number {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  const t = new Date();
  return Math.round((Date.UTC(y, m - 1, day) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())) / 86_400_000);
}

export const titleCase = (s: string) =>
  s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

/** Which surface this browser tab is: vendor.localhost, <gym>.localhost or the bare landing host. */
export function detectSurface(): { kind: 'vendor' } | { kind: 'gym'; slug: string } | { kind: 'landing' } {
  const host = window.location.hostname.toLowerCase();
  const path = window.location.pathname;
  const parts = host.split('.');
  if (path === '/embed') return { kind: 'landing' };
  if (/^\/vendor-console(?:\/|$)/.test(path)) return { kind: 'vendor' };
  if (/^\/(admin|kiosk|invite)(?:\/|$)/.test(path)) return { kind: 'gym', slug: parts[0] ?? host };
  if (parts.length >= 2) {
    const sub = parts[0]!;
    if (sub === 'vendor') return { kind: 'vendor' };
    if (path !== '/' && sub !== 'www' && sub !== 'app') return { kind: 'gym', slug: sub };
  }
  return { kind: 'landing' };
}
