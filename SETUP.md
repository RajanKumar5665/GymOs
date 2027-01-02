# GymOS web setup

## Local on Windows

Use Node 24, npm and PostgreSQL. The existing installation already has backend/.env. Leave that file in place. In Command Prompt run

```bat
cd /d C:\GymOs
run-local.cmd
```

The command builds the two web clients and starts a single loopback server. Keep the terminal open. Stop it with Ctrl+C. For a faster restart without rebuilding, use `run-local.cmd --built`. If port 4100 is already in use by GymOS, use the open instance or stop it first. No Android Studio, Expo Go or native install is needed.

| Portal | Local address |
| --- | --- |
| Operator | http://vendor.localhost:4100/vendor-console |
| Example gym | http://ironclub.localhost:4100/admin |
| Member web app | http://localhost:4100/member-app/ |

On a fresh checkout only, copy backend/.env.example to backend/.env, replace database credentials and generate independent keys as described below. Use a separate local PostgreSQL cluster. Inside backend run `npm ci`, `npm run db:setup` and optionally `npm run db:seed` for demo data. Never seed a production database. The example gym exists only with demo data or if you created ironclub. Only one worker should run locally. Leave WhatsApp credentials commented out locally to use development codes and invite links.

## Production on Vercel

GitHub main deploys two projects. Add production variables only in each project's Settings → Environment Variables. Redeploy after changes. Keep local backend/.env separate. Never commit a populated env file.

* [Frontend settings](https://vercel.com/rajan-mandals-projects/gymos-rajan5665/settings/environment-variables) use `VITE_API_URL=/api/v1`. The frontend project builds the admin UI and the installable member site. Its rewrite in frontend/vercel.json targets gymos-api-rajan5665.vercel.app. Keep that destination in sync if you rename the API project. The web app uses same-origin requests. EXPO_PUBLIC_API_URL is unnecessary for browsers.
* [Backend settings](https://vercel.com/rajan-mandals-projects/gymos-api-rajan5665/settings/environment-variables) use [the annotated Vercel example](backend/deploy/vercel.env.example). Replace every REPLACE_ME value. Leave DEV_EXPOSE_OTP and RUN_WORKER_IN_PROCESS false. Do not copy WEB_DIST_DIR, BIND_ADDRESS or local database URLs into Vercel.

### Database and operator

1. Provision hosted PostgreSQL with the restricted gymos_app and gymos_vendor roles and a migration owner. Follow [the database setup](backend/deploy/README.md#database-and-integrations) for grants, migrations and RLS validation. Check your provider supports the required role privileges. DATABASE_URL must use the restricted app role. DATABASE_VENDOR_PASSWORD belongs to the separate vendor role on the same database. Keep the admin and migration logins out of both web projects.
2. Generate three different values, one each for JWT_ACCESS_SECRET, QR_SECRET and ENCRYPTION_KEY. Run the following command three times in a private terminal. Store a recovery copy of the encryption key.

```bat
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

3. On the configured Windows PC, run create-operator.cmd from the repository root under the same Windows account. It reads backend/.env.operator.dpapi (private, machine-specific, never commit). Keep a secure backup of the production ENCRYPTION_KEY. On another machine use a protected environment with the matching production secrets and backend/src/scripts/create-vendor-admin.ts. Install frontend and backend dependencies first. The Windows wizard opens a private local page for 30 minutes. Paste the Neon production neondb connection URL for gymos_vendor, enter your details and password, scan the QR code with Google Authenticator, enter the current code and click Create production operator. The wizard refuses a second operator. Close the tab after setup. The operator manages gyms. Each gym owner has the OWNER role restricted to that gym. Never issue a platform SUPER_ADMIN account to a gym owner.
4. Run the queue worker separately from the API, using the same runtime secrets and `node dist/worker.js` from a built backend on a persistent Node host. Scheduled messages, invoice dispatch and retention jobs need it. The interactive operator onboarding flow creates the gym directly.

### WhatsApp

Operator setup can proceed without Meta. OTP, password resets and staff invitations require a configured WhatsApp sender. Gym super admin invitations do not: the operator console shows the link to copy and share.

Use your Meta phone number ID, access token, app secret, webhook verification token and supported Graph version such as v27.0. Use approved template names and matching language. OTP needs an authentication template with the same code in the body and copy button. Invitation parameters are name, gym, role and link. Password reset has one link. Register the webhook at `https://gymos-api-rajan5665.vercel.app/api/v1/webhooks/whatsapp`. No SMS or email delivery account is used. Email can still identify a staff login. Users without a verified phone cannot receive password reset links.

### Operator and gyms

The current operator URL is https://gymos-rajan5665.vercel.app/vendor-console. Members open https://gymos-rajan5665.vercel.app/member-app/ and choose Add GymOS to Home Screen. On iPhone use Safari → Share → Add to Home Screen. Live data, check-ins and OTP require an internet connection.

For automatic gym addresses, first add your own apex and wildcard domains to the **frontend** project. Follow [Vercel's DNS and certificate instructions](https://vercel.com/docs/domains/working-with-domains/add-a-domain). For example, use yourbrand.in and *.yourbrand.in with the three matching URLs in the backend Vercel example. Reserve operator.yourbrand.in for the console. The platform-provided vercel.app address does not provide a wildcard under your project name. Until your own wildcard is set up, use Custom domain with a hostname you control.

1. Sign into the operator console. Create a gym, supply its slug, plan and gym super admin's contact details.
2. For managed subdomains, ironclub becomes https://ironclub.yourbrand.in/admin. For an external custom hostname, add it to the frontend project and follow its DNS instructions. Publish the separate _gymos-verification TXT record shown in GymOS and verify ownership.
3. Move the gym from Setup to Test, choose Create invite link, share the link with the owner if WhatsApp did not send it, and have the owner set a password and sign in at that gym's address with their mobile number. Choose Turn on all plan modules so the owner can see the features in their plan. The invite is single-use and expires after 72 hours. Complete the onboarding checklist before moving to Live.
4. Confirm [API readiness](https://gymos-api-rajan5665.vercel.app/api/v1/ready) returns HTTP 200, test real delivery, confirm the operator URL is refused on a gym domain and check a second gym cannot open the first gym's invite. Health alone does not test database access.
