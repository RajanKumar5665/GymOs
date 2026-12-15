/**
 * Every error code the API can return. Clients translate these.
 * Add new codes here before throwing them in the backend.
 */
export const ERROR_CODES = {
  // generic
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  PERMISSION_DENIED: 403,
  MODULE_DISABLED: 403,
  TENANT_SUSPENDED: 403,
  TENANT_MISMATCH: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  // auth
  INVALID_CREDENTIALS: 401,
  MFA_REQUIRED: 401,
  INVALID_MFA_CODE: 401,
  OTP_INVALID: 401,
  OTP_EXPIRED: 401,
  ACCOUNT_LOCKED: 403,
  INVITATION_INVALID: 422,
  INVITATION_EXPIRED: 422,
  NOT_A_MEMBER_OF_TENANT: 403,
  // vendor
  SLUG_TAKEN: 409,
  SLUG_RESERVED: 422,
  // limits
  PLAN_LIMIT_MEMBERS: 422,
  PLAN_LIMIT_BRANCHES: 422,
  PLAN_LIMIT_STAFF: 422,
  // members
  MEMBER_PHONE_EXISTS: 409,
  GYM_CODE_INVALID: 422,
  ALREADY_ENROLLED: 409,
  // memberships
  PLAN_INACTIVE: 422,
  MEMBERSHIP_NOT_ACTIVE: 422,
  FREEZE_LIMIT_REACHED: 422,
  FREEZE_NOT_ALLOWED: 422,
  // billing
  PAYMENT_EXCEEDS_BALANCE: 422,
  INVOICE_NOT_PAYABLE: 422,
  DISCOUNT_EXCEEDS_PRICE: 422,
  // attendance
  QR_INVALID: 422,
  QR_EXPIRED: 422,
  CHECKIN_DENIED: 422,
  // leads
  LEAD_ALREADY_CONVERTED: 409,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}
