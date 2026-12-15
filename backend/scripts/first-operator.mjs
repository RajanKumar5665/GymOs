// Run manually in a private Windows terminal. No public signup endpoint.
import { execFileSync } from 'node:child_process';
import { Writable } from 'node:stream';
import { encryptWithKey } from '../src/lib/encrypt-value.ts';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import pg from 'pg';
import { z } from 'zod';
import { hashPassword } from '../src/lib/password.ts';
import { generateTotpSecret, verifyTotp } from '../src/lib/totp.ts';

const privateInput = (command) =>
  execFileSync('powershell.exe', ['-NoProfile', '-Command', "$ErrorActionPreference='Stop'; " + command], {
    encoding: 'utf8',
    stdio: ['inherit', 'pipe', 'inherit'],
  }).trim();

const loadKey = () =>
  privateInput(`
  Add-Type -AssemblyName System.Security
  $bytes = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath '.env.operator.dpapi').Path)
  [Text.Encoding]::ASCII.GetString([Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,'CurrentUser'))
`);

async function main() {
  const encryptionKey = z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .parse(loadKey());
  if (process.argv.includes('--check')) {
    console.log('Windows key available. No connection or account changes.');
    return;
  }
  if (!input.isTTY || !output.isTTY) throw new Error('Interactive terminal required');
  let hidden = false;
  const display = new Writable({
    write(chunk, _encoding, done) {
      if (hidden) done();
      else output.write(chunk, done);
    },
  });
  const readline = createInterface({ input, output: display, terminal: true, historySize: 0 });
  const secret = async (prompt) => {
    output.write(prompt);
    hidden = true;
    try {
      return await readline.question('');
    } finally {
      hidden = false;
      output.write('\n');
    }
  };
  let db;
  try {
    console.log('Create the FIRST GymOS production operator. No existing account will be overwritten.');
    const url = new URL((await secret('Neon Connect URL for gymos_vendor (hidden): ')).trim());
    if (
      !['postgresql:', 'postgres:'].includes(url.protocol) ||
      url.username !== 'gymos_vendor' ||
      !url.hostname.endsWith('.neon.tech') ||
      !url.password ||
      url.pathname !== '/neondb'
    ) {
      console.error('Select gymos_vendor and neondb in Neon Connect.');
      process.exitCode = 1;
      return;
    }
    db = new pg.Client({
      host: url.hostname,
      port: 5432,
      user: 'gymos_vendor',
      database: 'neondb',
      password: decodeURIComponent(url.password),
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 10000,
    });
    await db.connect();
    if ((await db.query('SELECT 1 FROM platform.vendor_admins LIMIT 1')).rowCount) {
      console.log('An operator already exists. No changes made.');
      return;
    }
    const email = z.email().parse((await readline.question('Operator email: ')).trim().toLowerCase());
    const name = z
      .string()
      .trim()
      .min(2)
      .max(100)
      .parse(await readline.question('Full name: '));
    const password = z
      .string()
      .min(12)
      .max(128)
      .parse(await secret('New operator password (12-128 characters, hidden): '));
    if (password !== (await secret('Repeat password: '))) throw new Error('Mismatch');
    const otp = generateTotpSecret();
    console.log('In your authenticator add a time-based account for GymOS. Keep this key private.');
    console.log(otp);
    if (!verifyTotp(otp, (await secret('Current six-digit authenticator code: ')).trim())) {
      console.error('Code did not match. No account created.');
      process.exitCode = 1;
      return;
    }
    if ((await readline.question('Type CREATE to add ' + email + ' on ' + url.hostname + ': ')) !== 'CREATE') return;
    const hash = await hashPassword(password);
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(727002)');
    const created = await db.query(
      `INSERT INTO platform.vendor_admins(email,full_name,password_hash,role,mfa_secret_enc)
      SELECT $1,$2,$3,'SUPER_ADMIN',$4 WHERE NOT EXISTS (SELECT 1 FROM platform.vendor_admins)
      ON CONFLICT DO NOTHING`,
      [email, name, hash, encryptWithKey(otp, Buffer.from(encryptionKey, 'hex'))],
    );
    await db.query('COMMIT');
    console.log(
      created.rowCount === 1 ? 'Operator created. Sign in using password and authenticator.' : 'No changes made.',
    );
  } finally {
    readline.close();
    if (db) await db.end();
  }
}
main().catch(() => {
  console.error('Setup stopped. Check the Windows key, Neon vendor connection and input values.');
  process.exitCode = 1;
});
