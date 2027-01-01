// Run manually in a private Windows terminal. No public signup endpoint.
import { execFileSync } from 'node:child_process';
import { encryptWithKey } from '../src/lib/encrypt-value.ts';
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

import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
const ui = createRequire(new URL('../../frontend/package.json', import.meta.url));
const { createElement } = ui('react');
const { renderToStaticMarkup } = ui('react-dom/server');
const { QRCodeSVG } = ui('qrcode.react');

function renderQR(email, otp) {
  const uri =
    'otpauth://totp/GymOS:' +
    encodeURIComponent(email) +
    '?secret=' +
    otp +
    '&issuer=GymOS&algorithm=SHA1&digits=6&period=30';
  return renderToStaticMarkup(createElement(QRCodeSVG, { value: uri, size: 252, marginSize: 4, level: 'M' }));
}

async function wizard(encryptionKey) {
  const route = '/' + randomBytes(24).toString('hex');
  const formToken = randomBytes(32).toString('hex');
  const otp = generateTotpSecret();
  const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const account = z.email().optional().parse(process.env.GYMOS_SETUP_EMAIL);
  const name = process.env.GYMOS_SETUP_NAME || '';
  const form = (
    message = '',
  ) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GymOS | Operator setup</title>
<style>*{box-sizing:border-box}body{margin:0;background:#101213;color:#eff3f4;font:16px/1.45 Segoe UI,sans-serif}main{max-width:880px;margin:4vh auto;padding:24px}section{display:flex;flex-wrap:wrap;gap:24px}article{flex:1;min-width:260px}strong,b{color:#c0fa52}h1{margin:6px 0 24px}input,button{display:block;width:100%;padding:11px;border-radius:8px;border:1px solid #505655;background:#202425;color:white;font:inherit;margin:4px 0 12px}button{background:#bef451;color:#121413;font-weight:bold;cursor:pointer}svg{border-radius:12px;max-width:100%}p{color:#c2c6c8}aside{color:#ffb477}a{color:#bef451}</style>
<main><strong>GYMOS &nbsp; / &nbsp; PRODUCTION</strong><h1>Set up your first operator</h1><aside>${message}</aside>
<form method="post" autocomplete="off"><input type="hidden" name="formToken" value="${formToken}"><section><article>
<b>01 &nbsp; Super admin</b>
<label>Full name<input name="name" required minlength="2" maxlength="100" value="${escape(name)}"></label>
<label>Login email<input name="email" type="email" required value="${escape(account || '')}" ${account ? 'readonly' : ''}></label>
<label>Neon connection URL<input name="url" type="password" required autocomplete="off" placeholder="postgresql://gymos_vendor:…"></label>
<p>Neon → Connect → production → neondb → gymos_vendor. Paste the connection URL only.</p>
<label>New password (12–128 characters)<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label>
<label>Repeat password<input name="again" type="password" autocomplete="new-password" required></label>
</article><article><b>02 &nbsp; Google Authenticator</b>
<p>Tap + then Scan a QR code. Scan this screen with your phone.</p>
${renderQR(account || 'Operator', otp)}
<details><summary>Can't scan? Enter a time-based key</summary><code>${otp}</code></details>
<label>6-digit code<input name="code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code" required></label>
<button>Create production operator</button></article></section></form></main></html>`;
  let busy = false,
    attempts = 0,
    finished = false;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (req.headers.host !== host || req.url !== route || finished) {
      res.writeHead(404);
      return res.end();
    }
    if (req.method === 'GET') return res.end(form());
    if (
      req.method !== 'POST' ||
      (req.headers.origin && req.headers.origin !== 'null' && req.headers.origin !== 'http://' + host) ||
      req.headers['sec-fetch-site'] === 'cross-site' ||
      req.headers['content-type']?.split(';')[0].trim() !== 'application/x-www-form-urlencoded'
    ) {
      res.writeHead(403);
      return res.end('Open the setup page from create-operator.cmd and submit from that tab.');
    }
    if (busy) {
      res.writeHead(409);
      return res.end('Your previous submission is still processing.');
    }
    busy = true;
    let db;
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 16384) throw Error();
      }
      const data = Object.fromEntries(new URLSearchParams(body));
      if (data.formToken !== formToken) {
        res.writeHead(403);
        return res.end('Open the setup page again to refresh your form.');
      }
      const email = z.email().parse(data.email.trim().toLowerCase());
      if (account && account.toLowerCase() !== email) throw Error();
      const fullName = z.string().trim().min(2).max(100).parse(data.name);
      const password = z.string().min(12).max(128).parse(data.password);
      if (password !== data.again) return res.end(form('Passwords did not match.'));
      if (++attempts > 10) {
        server.close();
        return res.end('Too many attempts. Restart setup.');
      }
      if (!verifyTotp(otp, data.code))
        return res.end(form('Check the current code in Google Authenticator. The QR code has not changed.'));
      const url = new URL(data.url.trim());
      if (
        !['postgresql:', 'postgres:'].includes(url.protocol) ||
        url.username !== 'gymos_vendor' ||
        !url.hostname.endsWith('.neon.tech') ||
        !url.password ||
        url.pathname !== '/neondb'
      )
        return res.end(form('Select gymos_vendor and neondb in Neon Connect.'));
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
      const hash = await hashPassword(password);
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(727002)');
      const created = await db.query(
        `INSERT INTO platform.vendor_admins(email,full_name,password_hash,role,mfa_secret_enc)
 SELECT $1,$2,$3,'SUPER_ADMIN',$4 WHERE NOT EXISTS (SELECT 1 FROM platform.vendor_admins)
 ON CONFLICT DO NOTHING`,
        [email, fullName, hash, encryptWithKey(otp, Buffer.from(encryptionKey, 'hex'))],
      );
      await db.query('COMMIT');
      finished = true;
      console.log(created.rowCount === 1 ? 'Operator created.' : 'An operator already exists. No changes.');
      res.end(
        (created.rowCount === 1 ? 'Operator created.' : 'An operator already exists. No changes made.') +
          ' <a href="https://gymos-rajan5665.vercel.app/vendor-console">Open GymOS Operator Console</a>',
      );
      server.close();
    } catch {
      res.end(form('Could not complete setup. Check the vendor URL, database access and form details.'));
    } finally {
      if (db) await db.end().catch(() => {});
      busy = false;
    }
  });
  let host;
  server.listen(0, '127.0.0.1', () => {
    host = '127.0.0.1:' + server.address().port;
    const address = 'http://' + host + route;
    console.log('Local setup open for 30 minutes. Keep this window open.');
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', address], (err) => {
      if (err) console.log(address);
    });
  });
  setTimeout(() => server.close(), 1800000).unref();
}
async function main() {
  const encryptionKey = z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .parse(loadKey());
  if (process.argv.includes('--check')) {
    if (!renderQR('test@example.com', generateTotpSecret()).includes('<svg')) throw Error();
    console.log('Windows key and QR rendering available. No account changes.');
    return;
  }
  await wizard(encryptionKey);
}
main().catch(() => {
  console.error('Setup stopped. Check the Windows key, Neon vendor connection and input values.');
  process.exitCode = 1;
});
