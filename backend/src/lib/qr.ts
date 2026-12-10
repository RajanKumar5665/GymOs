/**
 * Signed, rotating QR payloads for attendance.
 *
 *   Kiosk QR  (member scans):   G1.K.<branchId>.<window>.<sig>   sig = HMAC(branch secret, K|tenant|branch|window)
 *   Member QR (staff scans):    G1.M.<memberId>.<window>.<sig>   sig = HMAC(QR_SECRET,     M|tenant|member|window)
 *
 * A window is 30 s. We accept the current and the previous window, so a payload lives ≤ 60 s.
 * Screenshots shared on WhatsApp are useless a minute later.
 */
import { config } from '../config';
import { hmac, safeEqual } from './crypto';

export const QR_WINDOW_SECONDS = 30;
const PREFIX = 'G1';

export type QrKind = 'K' | 'M';

export function currentWindow(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / QR_WINDOW_SECONDS);
}

function sign(secret: string, kind: QrKind, tenantId: string, subjectId: string, window: number): string {
  return hmac(secret, `${kind}|${tenantId}|${subjectId}|${window}`).toString('base64url').slice(0, 22);
}

export function buildKioskQr(branchSecret: string, tenantId: string, branchId: string, nowMs = Date.now()) {
  const window = currentWindow(nowMs);
  const payload = [PREFIX, 'K', branchId, window, sign(branchSecret, 'K', tenantId, branchId, window)].join('.');
  const expiresAt = new Date((window + 1) * QR_WINDOW_SECONDS * 1000).toISOString();
  return { payload, expiresAt, refreshInSeconds: QR_WINDOW_SECONDS - (Math.floor(nowMs / 1000) % QR_WINDOW_SECONDS) };
}

export function buildMemberQr(tenantId: string, memberId: string, nowMs = Date.now()) {
  const window = currentWindow(nowMs);
  const payload = [PREFIX, 'M', memberId, window, sign(config.QR_SECRET, 'M', tenantId, memberId, window)].join('.');
  const expiresAt = new Date((window + 1) * QR_WINDOW_SECONDS * 1000).toISOString();
  return { payload, expiresAt };
}

export interface ParsedQr {
  kind: QrKind;
  subjectId: string;
  window: number;
  sig: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseQr(payload: string): ParsedQr | null {
  const parts = payload.trim().split('.');
  if (parts.length !== 5 || parts[0] !== PREFIX) return null;
  const [, kind, subjectId, w, sig] = parts as [string, string, string, string, string];
  if ((kind !== 'K' && kind !== 'M') || !UUID_RE.test(subjectId) || !/^\d+$/.test(w)) return null;
  return { kind, subjectId, window: Number(w), sig };
}

export type QrCheck = 'OK' | 'EXPIRED' | 'BAD_SIGNATURE';

export function verifyQr(parsed: ParsedQr, secret: string, tenantId: string, nowMs = Date.now()): QrCheck {
  const expected = sign(secret, parsed.kind, tenantId, parsed.subjectId, parsed.window);
  if (!safeEqual(expected, parsed.sig)) return 'BAD_SIGNATURE';
  const now = currentWindow(nowMs);
  if (parsed.window !== now && parsed.window !== now - 1) return 'EXPIRED';
  return 'OK';
}

export const memberQrSecret = () => config.QR_SECRET;
