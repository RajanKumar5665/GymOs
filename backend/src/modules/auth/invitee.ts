import type { Db } from '../../db/sql';
import { AppError } from '../../lib/errors';
import { authRepo, type IdentityRow } from './auth.repo';

/**
 * The existing account an invitation belongs to, if any. Staff sign in by mobile number, so an
 * invitation must never end in an account that cannot use the invited number.
 *
 * Owner links are shared by hand and do not prove control of the phone. They can therefore only join
 * a phone account that already has a password to check. Staff links are delivered to the phone itself.
 */
export async function findInvitee(
  db: Db,
  inv: { email: string; phone?: string | null; roleKey: string },
): Promise<IdentityRow | null> {
  const byEmail = await authRepo.findIdentityByEmail(db, inv.email);
  const byPhone = inv.phone ? await authRepo.findIdentityByPhone(db, inv.phone) : null;
  if (!byPhone || byPhone.id === byEmail?.id) return byEmail;
  if (byEmail?.phone) return byEmail;
  if (!byEmail && (byPhone.passwordHash || inv.roleKey !== 'OWNER')) return byPhone;
  throw new AppError('CONFLICT', 'This mobile number belongs to another GymOS account. Use a different number.');
}
