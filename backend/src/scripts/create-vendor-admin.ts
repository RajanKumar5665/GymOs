/**
 * Bootstrap a vendor admin (there is no public vendor sign-up).
 *   npm run vendor:create-admin -- --email you@company.com --name "Your Name" --password "..." [--role SUPER_ADMIN] [--no-mfa]
 * Prints an otpauth:// URL – add it to Google Authenticator / 1Password.
 * --no-mfa is refused in production.
 */
import { parseArgs } from 'node:util';
import { phone } from '@gymos/shared';
import { config } from '../config';
import { closePool } from '../db/pool';
import { withVendor } from '../db/sql';
import { encrypt } from '../lib/crypto';
import { hashPassword } from '../lib/password';
import { generateTotpSecret, otpauthUrl } from '../lib/totp';
import { authRepo } from '../modules/auth/auth.repo';

export async function createVendorAdmin(input: {
  email: string;
  phone?: string;
  name: string;
  password: string;
  role?: string;
  mfa: boolean;
}) {
  if (input.password.length < 12) throw new Error('Vendor passwords must be at least 12 characters');
  if (!input.mfa && config.isProd) throw new Error('MFA is mandatory for vendor admins in production');
  const secret = input.mfa ? generateTotpSecret() : null;
  const email = input.email.trim().toLowerCase();
  const { id } = await withVendor(async (db) =>
    authRepo.createVendorAdmin(db, {
      email,
      phone: input.phone ? phone.parse(input.phone) : undefined,
      fullName: input.name,
      passwordHash: await hashPassword(input.password),
      role: input.role ?? 'SUPER_ADMIN',
      mfaSecretEnc: secret ? encrypt(secret) : null,
    }),
  );
  return { id, otpauth: secret ? otpauthUrl(secret, email) : null };
}

async function main() {
  const { values } = parseArgs({
    options: {
      email: { type: 'string' },
      phone: { type: 'string' },
      name: { type: 'string', default: 'Vendor Admin' },
      password: { type: 'string' },
      role: { type: 'string', default: 'SUPER_ADMIN' },
      'no-mfa': { type: 'boolean', default: false },
    },
  });
  if (!values.email || !values.password) {
    console.error(
      'Usage: npm run vendor:create-admin -- --email you@x.com --password "<12+ chars>" [--name "..."] [--no-mfa]',
    );
    process.exit(1);
  }
  const r = await createVendorAdmin({
    email: values.email,
    phone: values.phone,
    name: values.name!,
    password: values.password,
    role: values.role,
    mfa: !values['no-mfa'],
  });
  console.log(`✔ Vendor admin ready: ${values.email} (${r.id})`);
  if (r.otpauth) console.log(`\nAdd this to your authenticator app:\n${r.otpauth}\n`);
  else console.log('⚠ MFA is OFF for this admin (development only).');
  await closePool();
}

if (process.argv[1]?.includes('create-vendor-admin')) {
  main().catch((err) => {
    console.error(`✖ ${(err as Error).message}`);
    process.exit(1);
  });
}
