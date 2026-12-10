import { describe, expect, it } from 'vitest';
import { normalizePhone } from '@gymos/shared';
import { addDays, dayBounds, diffDays } from '../src/lib/dates';
import { computeLine, fiscalYear, formatInvoiceNumber, splitTax } from '../src/lib/gst';
import { totpAt, verifyTotp } from '../src/lib/totp';
import { streak } from '../src/modules/member-app/member-app.service';
import { decrypt, encrypt } from '../src/lib/crypto';
import { databaseConnections, dedicatedProvisioningUrl } from '../src/config/database';

describe('database connection configuration', () => {
  it('derives distinct role credentials on one database address and retains TLS options', () => {
    const password = 'test%23:#@?';
    const connections = databaseConnections({
      DATABASE_URL: 'postgresql://gymos_app:app@localhost:5433/gymos?sslmode=verify-full',
      DATABASE_OWNER_PASSWORD: password,
      DATABASE_VENDOR_PASSWORD: 'vendor',
      DATABASE_ADMIN_PASSWORD: 'local-admin',
    });
    const migration = new URL(connections.migration!);
    expect(migration.username).toBe('gymos_owner');
    expect(decodeURIComponent(migration.password)).toBe(password);
    expect(migration.host).toBe('localhost:5433');
    expect(migration.pathname).toBe('/gymos');
    expect(migration.searchParams.get('sslmode')).toBe('verify-full');
    expect(new URL(connections.vendor!).username).toBe('gymos_vendor');
    expect(new URL(connections.admin!).pathname).toBe('/postgres');
    expect(new URL(dedicatedProvisioningUrl('postgresql://app@db2.example.com/secondary', password)).hostname).toBe(
      'db2.example.com',
    );
  });
});

describe('gst', () => {
  it('inclusive 18%: ₹1,500 → taxable 1271.19 + tax 228.81', () => {
    const l = computeLine({
      unitPricePaise: 150_000,
      quantity: 1,
      discountPaise: 0,
      gstRateBp: 1800,
      priceIncludesGst: true,
    });
    expect(l).toMatchObject({ taxablePaise: 127_119, taxPaise: 22_881, lineTotalPaise: 150_000 });
  });
  it('exclusive 18% with discount', () => {
    const l = computeLine({
      unitPricePaise: 100_000,
      quantity: 2,
      discountPaise: 20_000,
      gstRateBp: 1800,
      priceIncludesGst: false,
    });
    expect(l).toMatchObject({ taxablePaise: 180_000, taxPaise: 32_400, lineTotalPaise: 212_400 });
  });
  it('odd paisa goes to SGST; inter-state → IGST', () => {
    expect(splitTax(101, true)).toEqual({ cgst: 50, sgst: 51, igst: 0 });
    expect(splitTax(101, false)).toEqual({ cgst: 0, sgst: 0, igst: 101 });
  });
  it('rejects discount above price', () => {
    expect(() =>
      computeLine({ unitPricePaise: 100, quantity: 1, discountPaise: 101, gstRateBp: 0, priceIncludesGst: true }),
    ).toThrow();
  });
  it('financial year + 16-char invoice numbers', () => {
    expect(fiscalYear('2026-12-03')).toBe('26-27');
    expect(fiscalYear('2027-03-31')).toBe('26-27');
    expect(fiscalYear('2027-04-01')).toBe('27-28');
    expect(formatInvoiceNumber('IRN', '26-27', 123)).toBe('IRN/26-27/000123');
    expect(() => formatInvoiceNumber('LONG', '26-27', 1)).toThrow();
  });
});

describe('dates', () => {
  it('adds and diffs calendar days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(diffDays('2026-12-01', '2026-12-31')).toBe(30);
  });
  it('IST day bounds are 18:30Z the previous day', () => {
    expect(dayBounds('2026-12-03', 'Asia/Kolkata')).toEqual({
      from: '2026-12-02T18:30:00.000Z',
      to: '2026-12-03T18:30:00.000Z',
    });
  });
  it('streak counts back from today or yesterday', () => {
    expect(streak(['2026-12-03', '2026-12-02', '2026-11-30'], '2026-12-03')).toBe(2);
    expect(streak(['2026-12-02', '2026-12-01'], '2026-12-03')).toBe(2);
    expect(streak(['2026-11-30'], '2026-12-03')).toBe(0);
  });
});

describe('misc', () => {
  it('normalises Indian phone numbers', () => {
    expect(normalizePhone('98765 43210')).toBe('+919876543210');
    expect(normalizePhone('09876543210')).toBe('+919876543210');
    expect(normalizePhone('+91-98765-43210')).toBe('+919876543210');
  });
  it('TOTP matches RFC 6238 test vector', () => {
    // RFC 6238 SHA1 secret "12345678901234567890" = base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ, T=59s → 94287082 (last 6: 287082)
    expect(totpAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
    expect(verifyTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '287082', 59_000)).toBe(true);
  });
  it('AES-GCM round trip and tamper detection', () => {
    const c = encrypt('secret');
    expect(decrypt(c)).toBe('secret');
    expect(() => decrypt(c.slice(0, -2) + 'xx')).toThrow();
  });
});
