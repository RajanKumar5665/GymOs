# GymOS production launch

This example uses one Linux host with systemd, Node 24 at /usr/bin/node, Nginx with ssl_reject_handshake support, and a private PostgreSQL server. Run one API and one worker. Use separate staging and production environments. Replace fitbrand.example everywhere with your domain. Keep credentials outside the checkout.

## DNS and routing

| DNS name | Type | Target |
| --- | --- | --- |
| @ | A | Public IPv4 of Nginx |
| * | A | Same IPv4 |
| app.client.example | CNAME in the client's DNS | api.fitbrand.example |
| _gymos-verification.app.client.example | TXT in the client's DNS | Token from Vendor Console |

The last two rows apply only to a client using its own hostname. Keep the platform records DNS-only for this single-proxy setup. Check existing explicit records and IPv6 routing before switching traffic. Keep the database private and allow public web traffic only to Nginx on 80 and 443.

1. Issue one certificate covering fitbrand.example and *.fitbrand.example with [automated DNS-01](https://letsencrypt.org/docs/challenge-types/). Restrict the DNS credential to the required zone. Configure renewal, reload Nginx after renewal and test renewal before launch.
2. Install gymos-proxy.conf in /etc/nginx/snippets and nginx.conf as /etc/nginx/conf.d/gymos.conf. Adjust certificate paths and resolve any duplicate default servers. Run `nginx -t` before reloading. The [proxy headers](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) preserve the tenant hostname and replace incoming client IP headers. Revisit trusted proxies and rate limiting before adding a CDN or more API instances.
3. For a managed gym, choose Subdomain in Vendor Console and create ironclub. Its registered address becomes ironclub.fitbrand.example/admin. A wildcard record alone never provisions a gym. Keep the same base domain for existing tenants unless you have migrated their stored hostnames and verified links.
4. For a client's hostname, select Custom during onboarding. Have the owner publish the CNAME and TXT above. Confirm ownership and issue a separate certificate for app.client.example. Duplicate the HTTPS server block with that exact server_name and its own certificate paths. Test and reload Nginx. Verify TXT in Vendor Console, complete onboarding and test the owner invite. Remove the mapping and certificate renewal on offboarding. DNS and certificate issuance are external operations.

## Build a clean release

Use a fresh Linux checkout containing backend, frontend and mobile as siblings. Install dependencies and build under a non-root build account. Keep the backend source migrations with the release. Do not copy local development databases, .env files or Windows node_modules.

```sh
set -eu
for app in backend frontend mobile
do
  npm --prefix "$app" ci
done
npm --prefix backend run typecheck
npm --prefix backend run build
npm --prefix frontend run build
npm --prefix mobile run build:web
```

Point /srv/gymos/current to the release. Web clients use the same origin. Set EXPO_PUBLIC_API_URL=https://api.fitbrand.example/api/v1 when building native mobile apps.

## Database and integrations

1. Confirm the PostgreSQL provider supports the roles and grants in src/db/setup.ts. On a fresh cluster provision gymos_owner for migrations with BYPASSRLS, gymos_app and gymos_vendor as separate restricted logins without BYPASSRLS. Create gymos owned by gymos_owner. Revoke public database access, grant CONNECT to both runtime roles and set their statement timeout to 5s. Use private connections with a trusted TLS CA. Do not run the local setup, seed, reset or test scripts on production.
2. In backend, inject MIGRATION_DATABASE_URL for the release job only. Run `./node_modules/.bin/tsx src/db/migrate.ts` and then as the owner run `SELECT platform.grant_vendor_runtime()` and `SELECT platform.grant_residency_runtime()`. Run `./node_modules/.bin/tsx src/db/check-rls.ts`. Check vendor access and tenant isolation in staging. Confirm subscription plans and master data are available before creating gyms.
3. Copy runtime.env.example to /etc/gymos/runtime.env, owned by root with mode 0600. Replace every placeholder. Generate JWT_ACCESS_SECRET, QR_SECRET and ENCRYPTION_KEY independently using `openssl rand -hex 32` for each. Back up the encryption key separately. Never regenerate it during a routine deployment. Keep owner and admin credentials out of runtime.
4. Configure an HTTPS messaging relay matching src/integrations/messaging.ts. It accepts bearer-authenticated JSON and must return a nonempty providerMessageId string. Verify real SMS OTP, invitation and password reset delivery. A provider account alone does not implement the relay. Keep CORS_ORIGINS empty for same-origin web. Configure Razorpay credentials and the gym-specific webhook shown by the app if taking payments. Test a signed test-mode event and duplicate delivery. WhatsApp invoices require the optional Meta settings in ../.env.example and the WhatsApp webhook.
5. Use the create-vendor-admin script in a protected admin session with runtime variables loaded. Keep MFA enabled. Protect the password and authenticator enrollment URI from shell history, logs and other users.

## Start, verify and recover

Create a dedicated gymos system user and group with read access to the release. Install gymos@.service under /etc/systemd/system. Run as the server administrator.

```sh
systemctl daemon-reload
systemctl enable --now gymos@server gymos@worker
nginx -t && systemctl reload nginx
```

After creating an active or trial gym, run `node backend/deploy/check.mjs fitbrand.example ironclub` from outside the server. Require all checks to pass. Verify member login, both GPS and camera punches on a real phone, admin actions, cross-gym isolation and worker delivery. Review selfie retention, access and consent before enrolling real members.

Monitor /api/v1/health for process availability and /api/v1/ready on the API hostname for database access and configured web entry files. The latter returns 503 on failure. Monitor worker backlog, failed sends, disk space, certificate expiry and database backups separately. Keep encrypted backups and test restoration. Before an upgrade snapshot the database and retain the previous release. If checks fail, stop traffic and restore the previous release only if migrations are compatible. Otherwise follow the tested database recovery plan. Restart both services after a release switch.
