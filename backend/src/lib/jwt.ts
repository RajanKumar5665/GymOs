import jwt from 'jsonwebtoken';
import { config } from '../config';
import { AppError } from './errors';

export type UserKind = 'STAFF' | 'MEMBER';

/** Access-token claims. Short names keep tokens small. */
export interface UserClaims {
  typ: 'user';
  sub: string; // identity id
  sid: string; // session id
  tid?: string; // selected tenant
  uid?: string; // gym.users id in that tenant
  knd?: UserKind;
  portal: UserKind;
  imp?: string; // vendor admin id when impersonating
}

export interface VendorClaims {
  typ: 'vendor';
  sub: string; // vendor admin id
  sid: string;
}

export type Claims = UserClaims | VendorClaims;

const ISSUER = 'gymos';
const AUDIENCES = { VENDOR: 'gymos-platform', STAFF: 'gymos-admin', MEMBER: 'gymos-member' };
const audience = (claims: Claims) => AUDIENCES[claims.typ === 'vendor' ? 'VENDOR' : claims.portal];

export function signAccessToken(claims: Claims, ttlSeconds = config.ACCESS_TOKEN_TTL_SECONDS): string {
  return jwt.sign(claims, config.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: ttlSeconds,
    issuer: ISSUER,
    audience: audience(claims),
  });
}

export function verifyAccessToken(token: string): Claims {
  try {
    const claims = jwt.verify(token, config.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: [AUDIENCES.VENDOR, AUDIENCES.STAFF, AUDIENCES.MEMBER],
    }) as Claims & { aud: string };
    if (claims.aud !== audience(claims)) throw new Error('Invalid token audience');
    return claims;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) throw new AppError('TOKEN_EXPIRED', 'Session expired');
    throw new AppError('UNAUTHENTICATED', 'Invalid token');
  }
}
