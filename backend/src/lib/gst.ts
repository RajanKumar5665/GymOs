/**
 * GST maths on integer paise. Rules:
 *  - Discount is applied to the gross (customer-facing) price before tax is split out.
 *  - Inclusive price: taxable = round(gross × 10000 / (10000 + rate)), tax = gross − taxable.
 *  - Exclusive price: tax = round(taxable × rate / 10000).
 *  - Intra-state → CGST + SGST (half each, SGST takes the odd paisa). Inter-state → IGST.
 */
export interface GstLineInput {
  unitPricePaise: number;
  quantity: number;
  discountPaise: number;
  gstRateBp: number;
  priceIncludesGst: boolean;
}

export interface GstLine {
  grossPaise: number; // unit × qty
  discountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  lineTotalPaise: number;
}

export function computeLine(input: GstLineInput): GstLine {
  const { unitPricePaise, quantity, discountPaise, gstRateBp, priceIncludesGst } = input;
  assertInt(unitPricePaise, quantity, discountPaise, gstRateBp);
  const gross = unitPricePaise * quantity;
  if (discountPaise > gross) throw new RangeError('Discount exceeds price');
  const afterDiscount = gross - discountPaise;

  let taxable: number;
  let tax: number;
  if (priceIncludesGst) {
    taxable = Math.round((afterDiscount * 10_000) / (10_000 + gstRateBp));
    tax = afterDiscount - taxable;
  } else {
    taxable = afterDiscount;
    tax = Math.round((taxable * gstRateBp) / 10_000);
  }
  return { grossPaise: gross, discountPaise, taxablePaise: taxable, taxPaise: tax, lineTotalPaise: taxable + tax };
}

export function splitTax(taxPaise: number, intraState: boolean): { cgst: number; sgst: number; igst: number } {
  if (!intraState) return { cgst: 0, sgst: 0, igst: taxPaise };
  const cgst = Math.floor(taxPaise / 2);
  return { cgst, sgst: taxPaise - cgst, igst: 0 };
}

/** Indian financial year label for a YYYY-MM-DD date: 2026-12-03 → "26-27", 2027-02-01 → "26-27". */
export function fiscalYear(isoDate: string): string {
  const [y, m] = isoDate.split('-').map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  const yy = (n: number) => String(n % 100).padStart(2, '0');
  return `${yy(start)}-${yy(start + 1)}`;
}

/** "IRN" + "26-27" + 123 → "IRN/26-27/000123" (≤ 16 chars for 3-char prefixes, GST rule). */
export function formatInvoiceNumber(prefix: string, fy: string, n: number): string {
  const s = `${prefix}/${fy}/${String(n).padStart(6, '0')}`;
  if (s.length > 16) throw new RangeError(`Invoice number too long: ${s}`);
  return s;
}

function assertInt(...values: number[]) {
  for (const v of values)
    if (!Number.isSafeInteger(v) || v < 0) throw new RangeError(`Money values must be non-negative integers, got ${v}`);
}
