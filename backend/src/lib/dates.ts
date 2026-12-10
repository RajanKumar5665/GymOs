/**
 * Business dates are 'YYYY-MM-DD' strings in the tenant's timezone. Never use `new Date()`
 * arithmetic for "today" in business logic – use todayInTenant(tz).
 */

export function todayInTenant(timezone: string, now = new Date()): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function toUtcDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUtcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const d = toUtcDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtcDate(d);
}

/** Whole days from a to b (b − a). */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtcDate(b).getTime() - toUtcDate(a).getTime()) / 86_400_000);
}

export function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}

/** Month boundaries for reports. */
export function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

/** [from, to) UTC instants for a local calendar day in `timezone`. */
export function dayBounds(date: string, timezone: string): { from: string; to: string } {
  const offset = tzOffsetMinutes(timezone, new Date(`${date}T12:00:00Z`));
  const start = new Date(Date.parse(`${date}T00:00:00Z`) - offset * 60_000);
  return { from: start.toISOString(), to: new Date(start.getTime() + 86_400_000).toISOString() };
}

/** [from, to) UTC instants covering local dates fromDate..toDate inclusive. */
export function rangeBounds(fromDate: string, toDate: string, timezone: string): { from: string; to: string } {
  return { from: dayBounds(fromDate, timezone).from, to: dayBounds(toDate, timezone).to };
}

function tzOffsetMinutes(timezone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((x) => x.type === t)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return Math.round((asUtc - at.getTime()) / 60_000);
}
