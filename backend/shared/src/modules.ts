/**
 * Module keys – single source of truth (mirrors docs/modules/module-registry.md).
 * Changing a key is a breaking change: it is stored in the DB and used in URLs.
 */
export const MODULES = {
  dashboard: 'dashboard',
  branches: 'branches',
  staff: 'staff',
  members: 'members',
  memberships: 'memberships',
  billing: 'billing',
  attendance: 'attendance',
  leads: 'leads',
  automations: 'automations',
  data_io: 'data_io',
  reports: 'reports',
  settings: 'settings',
  online_payments: 'online_payments',
  workouts: 'workouts',
  progress: 'progress',
  training: 'training',
  diet: 'diet',
  classes: 'classes',
  campaigns: 'campaigns',
  pos: 'pos',
  inventory: 'inventory',
  expenses: 'expenses',
  feedback: 'feedback',
  coupons: 'coupons',
  retention: 'retention',
  advanced_reports: 'advanced_reports',
  engagement: 'engagement',
} as const;

export type ModuleKey = (typeof MODULES)[keyof typeof MODULES];

export const MODULE_STATES = ['ENABLED', 'DISABLED', 'COMING_SOON'] as const;
export type ModuleState = (typeof MODULE_STATES)[number];

export const RELEASE_STATES = ['GA', 'BETA', 'COMING_SOON', 'DEPRECATED'] as const;
export type ReleaseState = (typeof RELEASE_STATES)[number];

export const LIMIT_KEYS = [
  'max_members',
  'max_branches',
  'max_staff',
  'max_kiosks',
  'wa_messages_month',
  'sms_messages_month',
] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

/** Human labels for UI. */
export const MODULE_LABELS: Record<ModuleKey, string> = {
  dashboard: 'Dashboard',
  branches: 'Branches',
  staff: 'Staff & Roles',
  members: 'Members',
  memberships: 'Memberships',
  billing: 'Billing',
  attendance: 'Attendance',
  leads: 'Leads',
  automations: 'Automations',
  data_io: 'Import / Export',
  reports: 'Reports',
  settings: 'Settings',
  online_payments: 'Online Payments',
  workouts: 'Workouts',
  progress: 'Progress',
  training: 'Personal Training',
  diet: 'Diet',
  classes: 'Classes',
  campaigns: 'Campaigns',
  pos: 'POS & Products',
  inventory: 'Inventory',
  expenses: 'Expenses',
  feedback: 'Feedback',
  coupons: 'Coupons & Referrals',
  retention: 'Retention',
  advanced_reports: 'Advanced Reports',
  engagement: 'Engagement',
};
