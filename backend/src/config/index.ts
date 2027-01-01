/**
 * The ONLY place that reads process.env. Everything else imports `config`.
 * The app refuses to boot with missing/invalid configuration.
 */
import { z } from 'zod';
import { databaseConnections, dedicatedProvisioningUrl } from './database';
import { productionIssues } from './production';

const pgUrl = z.url({ protocol: /^postgres(?:ql)?$/ });
const ResidencyProfiles = z.record(
  z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  z
    .strictObject({
      servingUrl: pgUrl,
      provisioningUrl: pgUrl.optional(),
      provisioningPassword: z.string().min(1).optional(),
    })
    .refine((profile) => !(profile.provisioningUrl && profile.provisioningPassword)),
);

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  BIND_ADDRESS: z.string().min(1).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  APP_BASE_DOMAIN: z.string().min(1),
  WEB_URL_TEMPLATE: z.string().includes('{slug}'),
  WEB_DIST_DIR: z.string().min(1).optional(),
  MEMBER_WEB_DIST_DIR: z.string().min(1).default('../mobile/dist/web'),
  VENDOR_WEB_URL: z.url(),
  CORS_ORIGINS: z.string().default(''),
  WHATSAPP_OTP_TEMPLATE: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,127}$/)
    .default('gymos_otp'),
  WHATSAPP_INVITE_TEMPLATE: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,127}$/)
    .default('gymos_invite'),
  WHATSAPP_RESET_TEMPLATE: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,127}$/)
    .default('gymos_reset'),
  WHATSAPP_PHONE_NUMBER_ID: z
    .string()
    .regex(/^\d{5,32}$/)
    .optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().min(16).optional(),
  WHATSAPP_APP_SECRET: z.string().min(16).optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().min(16).optional(),
  WHATSAPP_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.0$/)
    .optional(),
  WHATSAPP_INVOICE_TEMPLATE: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,127}$/)
    .optional(),
  WHATSAPP_INVOICE_LANGUAGE: z
    .string()
    .regex(/^[a-z]{2}(_[A-Z]{2})?$/)
    .default('en'),

  DATABASE_URL: pgUrl,
  VENDOR_DATABASE_URL: pgUrl.optional(),
  MIGRATION_DATABASE_URL: pgUrl.optional(),
  DATABASE_ADMIN_URL: pgUrl.optional(),
  DATABASE_VENDOR_PASSWORD: z.string().min(1).optional(),
  DATABASE_OWNER_PASSWORD: z.string().min(1).optional(),
  DATABASE_ADMIN_PASSWORD: z.string().min(1).optional(),
  TEST_DATABASE_NAME: z.string().default('gymos_test'),
  DB_POOL_MAX: z.coerce.number().int().min(1).default(20),
  RESIDENCY_PROFILES_JSON: z.string().default('{}'),
  DEDICATED_DATABASE_URL: pgUrl.optional(),
  DEDICATED_DATABASE_OWNER_PASSWORD: z.string().min(1).optional(),
  DEDICATED_DB_ALLOWED_HOSTS: z.string().default(''),

  JWT_ACCESS_SECRET: z.string().min(32),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'ENCRYPTION_KEY must be 64 hex chars'),
  QR_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),

  RUN_WORKER_IN_PROCESS: z.stringbool().default(false),
  DEV_EXPOSE_OTP: z.stringbool().default(false),
});

const parsed = Env.refine(
  (value) => Boolean(value.DEDICATED_DATABASE_URL) === Boolean(value.DEDICATED_DATABASE_OWNER_PASSWORD),
  'Set both DEDICATED_DATABASE_URL and DEDICATED_DATABASE_OWNER_PASSWORD to configure the secondary database.',
).safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment configuration:\n', z.prettifyError(parsed.error));
  process.exit(1);
}

const env = parsed.data;
if (env.NODE_ENV === 'production') {
  const issues = productionIssues(env, process.env.VERCEL === '1');
  if (issues.length) {
    console.error(issues.join('\n'));
    process.exit(1);
  }
}
const whatsapp = [
  env.WHATSAPP_PHONE_NUMBER_ID,
  env.WHATSAPP_ACCESS_TOKEN,
  env.WHATSAPP_APP_SECRET,
  env.WHATSAPP_VERIFY_TOKEN,
  env.WHATSAPP_GRAPH_VERSION,
  env.WHATSAPP_INVOICE_TEMPLATE,
];
if (whatsapp.some(Boolean) && !whatsapp.every(Boolean)) {
  console.error('Complete the WhatsApp Cloud API invoice configuration');
  process.exit(1);
}
const connections = databaseConnections(env);
let residencyProfiles: z.infer<typeof ResidencyProfiles>;
try {
  residencyProfiles = ResidencyProfiles.parse(JSON.parse(env.RESIDENCY_PROFILES_JSON));
} catch {
  console.error('Invalid RESIDENCY_PROFILES_JSON');
  process.exit(1);
}
if (env.DEDICATED_DATABASE_URL && env.DEDICATED_DATABASE_OWNER_PASSWORD) {
  if (Object.hasOwn(residencyProfiles, 'secondary')) {
    console.error('Configure the secondary database using the direct settings or the named profile once.');
    process.exit(1);
  }
  residencyProfiles.secondary = {
    servingUrl: env.DEDICATED_DATABASE_URL,
    provisioningPassword: env.DEDICATED_DATABASE_OWNER_PASSWORD,
  };
}

if (env.NODE_ENV === 'production' && env.DEV_EXPOSE_OTP) {
  console.error('❌ DEV_EXPOSE_OTP must be false in production');
  process.exit(1);
}
if (
  env.NODE_ENV === 'production' &&
  (!connections.vendor || new URL(connections.vendor).username === new URL(env.DATABASE_URL).username)
) {
  console.error('Production requires a separate vendor database login');
  process.exit(1);
}

export const config = {
  ...env,
  VENDOR_DATABASE_URL: connections.vendor,
  MIGRATION_DATABASE_URL: connections.migration,
  residencyProfiles: new Map(
    Object.entries(residencyProfiles).map(([name, profile]) => [
      name,
      {
        servingUrl: profile.servingUrl,
        provisioningUrl:
          profile.provisioningUrl ??
          (profile.provisioningPassword
            ? dedicatedProvisioningUrl(profile.servingUrl, profile.provisioningPassword)
            : undefined),
      },
    ]),
  ),
  isProd: env.NODE_ENV === 'production',
  apiOnly: process.env.VERCEL === '1',
  isTest: env.NODE_ENV === 'test',
  corsOrigins: env.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => new RegExp(s)),
  tenantWebUrl: (slug: string, hostname?: string): string => {
    if (hostname && hostname !== slug + '.' + config.APP_BASE_DOMAIN) return 'https://' + hostname;
    if (config.APP_BASE_DOMAIN.endsWith('.vercel.app')) return 'https://' + config.APP_BASE_DOMAIN + '/g/' + slug;
    return env.WEB_URL_TEMPLATE.replace('{slug}', slug);
  },
  reservedSlugs: new Set([
    'www',
    'api',
    'vendor',
    'operator',
    'admin',
    'app',
    'join',
    'mail',
    'static',
    'cdn',
    'help',
    'support',
    'status',
    'kiosk',
  ]),
} as const;

export type Config = typeof config;
