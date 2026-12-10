/**
 * Permission keys – `<module>.<action>`. Documented in docs/rules/permissions.md.
 * Update both together.
 */
export const PERMISSIONS = [
  'dashboard.read',
  'branches.manage',
  'branches.all',
  'staff.manage',
  'leads.read',
  'leads.write',
  'members.read',
  'members.write',
  'members.delete',
  'plans.manage',
  'memberships.write',
  'billing.read',
  'payments.collect',
  'payments.refund',
  'billing.void',
  'discounts.above_limit',
  'attendance.read',
  'attendance.write',
  'attendance.manage',
  'measurements.write',
  'automations.manage',
  'reports.read',
  'data.import',
  'data.export',
  'settings.manage',
  'classes.manage',
  'expenses.manage',
  'feedback.read',
  'coaching.manage',
  'inventory.manage',
  'pos.sell',
  'campaigns.manage',
  'coupons.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const SYSTEM_ROLES = ['OWNER', 'MANAGER', 'FRONT_DESK', 'TRAINER', 'ACCOUNTANT'] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

const ALL = [...PERMISSIONS];

/** Default permission bundles seeded for every new tenant. */
export const DEFAULT_ROLE_PERMISSIONS: Record<SystemRole, readonly Permission[]> = {
  OWNER: ALL,
  MANAGER: ALL.filter(
    (p) =>
      ![
        'branches.manage',
        'staff.manage',
        'members.delete',
        'billing.void',
        'data.import',
        'data.export',
        'settings.manage',
      ].includes(p),
  ),
  FRONT_DESK: [
    'dashboard.read',
    'leads.read',
    'leads.write',
    'members.read',
    'members.write',
    'memberships.write',
    'billing.read',
    'payments.collect',
    'pos.sell',
    'attendance.read',
    'attendance.write',
    'measurements.write',
  ],
  TRAINER: [
    'dashboard.read',
    'members.read',
    'attendance.read',
    'attendance.write',
    'measurements.write',
    'classes.manage',
    'coaching.manage',
  ],
  ACCOUNTANT: [
    'dashboard.read',
    'members.read',
    'billing.read',
    'payments.collect',
    'payments.refund',
    'billing.void',
    'reports.read',
    'branches.all',
    'expenses.manage',
  ],
};

export const ROLE_LABELS: Record<SystemRole, string> = {
  OWNER: 'Owner',
  MANAGER: 'Manager',
  FRONT_DESK: 'Front desk',
  TRAINER: 'Trainer',
  ACCOUNTANT: 'Accountant',
};
