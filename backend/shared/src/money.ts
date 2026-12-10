/** Money helpers safe for every runtime (web, mobile, node). Money is always integer paise. */

export function rupeesToPaise(rupees: number | string): number {
  const n = typeof rupees === 'string' ? Number(rupees) : rupees;
  if (!Number.isFinite(n)) throw new Error('Invalid amount');
  return Math.round(n * 100);
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

export function formatINR(paise: number): string {
  return inr.format(paise / 100);
}

/** Basis points → percent string, 1800 → "18%". */
export function formatRate(bp: number): string {
  return `${bp / 100}%`;
}
