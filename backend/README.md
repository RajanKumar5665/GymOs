# GymOS

GymOS provides a vendor console, a gym staff website, and an Expo member app for phones and browsers. It uses Node.js 22.12+, PostgreSQL 18, Express 5, React 19 with Vite, and React Native with Expo. The background worker uses PostgreSQL.

## Project structure

| Folder   | Ownership                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| backend  | API, business modules, PostgreSQL migrations and tooling, jobs, integration tests, and shared TypeScript contracts in `shared/` |
| frontend | React entry point, shared UI and API client, with gym, kiosk and vendor screens under `src/features/`                           |
| mobile   | Expo entry point, member screens, secure session client and design tokens                                                       |

## Start locally

Run from the directory containing the three folders. Install Node and PostgreSQL and start PostgreSQL first.

```powershell
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix mobile ci
if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
if (-not (Test-Path mobile/.env)) { Copy-Item mobile/.env.example mobile/.env }
```

Copy the environment files on first setup. Keep existing environment files when updating. Set the database credentials and generate three independent random secrets. Run the following command three times and use one result each for `JWT_ACCESS_SECRET`, `ENCRYPTION_KEY` and `QR_SECRET`.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

```powershell
npm --prefix backend run db:setup
npm --prefix backend run db:check-rls
npm --prefix backend run db:seed
```

Start each command in its own terminal.

```powershell
npm --prefix backend run dev
npm --prefix frontend run dev
npm --prefix mobile start
```

- Open [GymOS](http://localhost:5173), the [vendor console](http://vendor.localhost:5173/vendor-console), or the [Iron Club staff portal](http://ironclub.localhost:5173/admin). The seed command prints the demo logins and gym code.
- Android emulator uses `http://10.0.2.2:4000/api/v1` by default. Set `EXPO_PUBLIC_API_URL` to the API's LAN address for a phone on the same network, or use the HTTPS API for a deployed app.
- The local setup can run the job worker inside the API with `RUN_WORKER_IN_PROCESS=true`. To run it separately, set that option to false and start `npm --prefix backend run worker`.
- On an existing database, run `npm --prefix backend run db:migrate` to apply pending migrations. With dedicated databases, run `npm --prefix backend run db:rollout`. The test command rebuilds the configured test database.

## Member web app

Run the web export once from the project root. Then use the running backend and frontend terminals from the local setup above.

```powershell
npm.cmd --prefix mobile run build:web
```

Open [Member portal](http://localhost:5173/member-app/) or choose **Open member portal** from the GymOS home page. If Express serves the website directly, use [the API host's member portal](http://localhost:4000/member-app/). Links on a gym host redirect to the central member portal. A shared invite such as `/member-app/?gym=ABC123` prefills the code.

The browser app signs in by OTP and restores the session using an HttpOnly cookie. It has the same member features and module permissions as the phone app. Camera and location attendance require HTTPS or localhost and the member's permission. Members can show their personal QR at the front desk.

### Location attendance

In the staff portal, open **Attendance → Gym location**, select the branch, and set its coordinates and allowed radius. Use **Use my location at the gym** while standing at the entrance, or enter the coordinates manually. Once enabled, members use **Check in → Use my current location → Open selfie camera** in the app. They take a front-camera photo and confirm. GymOS verifies the position and its accuracy against that branch's radius. Check-out uses a new selfie at the same branch. Membership rules still apply at check-in.

Authorized staff can review both photos in **Attendance → View evidence** or close a missed checkout. GymOS stores the photos and distance from the center, with no raw member coordinates or background tracking. Photo access expires after 30 days, and the daily worker clears expired evidence while preserving attendance times. In a new native install, rebuild the app to include foreground location permissions.

For deployment, publish the contents of `mobile/dist/web` at `/member-app/`, with `/api/v1` on the same HTTPS origin. When Express serves the export, set `MEMBER_WEB_DIST_DIR` if the files are outside the default location. Rebuild before publishing mobile UI changes. For browser hot reload, run `npm.cmd --prefix mobile run web` with the local API running. Use the Expo `start` command for native devices.

## Database configuration

All gyms start on the primary PostgreSQL database. Configure a single primary connection address in `DATABASE_URL`. The gym API uses `gymos_app`. Optional role passwords reuse that address and its TLS settings.

```dotenv
DATABASE_URL=postgresql://gymos_app:APP_PASSWORD@localhost:5432/gymos
DATABASE_OWNER_PASSWORD=OWNER_PASSWORD
DATABASE_ADMIN_PASSWORD=LOCAL_POSTGRES_PASSWORD
DATABASE_VENDOR_PASSWORD=VENDOR_PASSWORD
```

- `DATABASE_OWNER_PASSWORD` supplies the migration and residency-transfer login, `gymos_owner`.
- `DATABASE_ADMIN_PASSWORD` is for local bootstrap only. It derives a connection as `postgres` to the `postgres` database.
- `DATABASE_VENDOR_PASSWORD` activates the separately restricted `gymos_vendor` login. Production requires a vendor login with its own database role.
- Existing `MIGRATION_DATABASE_URL`, `DATABASE_ADMIN_URL`, and `VENDOR_DATABASE_URL` settings take precedence for deployments with custom role names or separate endpoints.
- Store production passwords in the deployment secret manager. Restrict the owner login to migration tooling and the residency worker. Provide bootstrap credentials only to the bootstrap process.

### Dedicated second database

Create a separate PostgreSQL 18 database with the `gymos_owner` migration role and the restricted `gymos_app` runtime role. Apply `db:migrate` to the shared database first. Copy the gym ID from **Vendor Console → Gyms → Data Residency → Add dedicated connection**.

Run the preparation command manually in the VS Code PowerShell terminal. It applies pending migrations to the selected dedicated database and binds its identity to that gym. The masked prompt accepts the dedicated database's migration owner URL.

```powershell
$gymosOwnerInput = Read-Host 'Dedicated gymos_owner URL' -AsSecureString
$gymosOwnerText = [System.Net.NetworkCredential]::new('', $gymosOwnerInput).Password
$gymosOwnerText | npm.cmd --prefix backend run db:prepare-dedicated -- '<gym-id>'
Remove-Variable gymosOwnerInput,gymosOwnerText
```

1. In **Add dedicated connection**, paste the dedicated database's `gymos_app` URL, for example `postgresql://gymos_app:APP_PASSWORD@db2.example.com:5432/gymos_secondary?sslmode=verify-full`. Click **Verify and save**. GymOS stores the URL encrypted against that gym.
2. Select the connection, type the gym hostname and enter a reason. Click **Queue data move**. The worker copies and verifies the existing data before changing the route. A failed copy leaves the existing route active.
3. Repeat manual preparation on registered databases when upgrading GymOS. The control database retains the platform records, identities and sessions. Each dedicated database serves one gym.

For remote databases, infrastructure configures approved endpoints using `DEDICATED_DB_ALLOWED_HOSTS`, a comma-separated list of hostnames or host-and-port pairs. Remote connections require `sslmode=verify-full`. Loopback is available in development. Legacy environment-managed profiles still work with `db:rollout`.

## Application flows

| Surface    | Flow                                                                                                                                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vendor     | Sign in and verify MFA, create the gym, assign its plan and modules, verify its hostname, and issue the owner invitation. Use the gym detail page to resume setup, move through test and live, and manage suspension. Live requires the owner sign-in and recorded restore and handover evidence. Razorpay verification is required when enabled. |
| Gym staff  | Accept the owner invite on the gym host, set and confirm a password, then sign in at `/admin` with the mobile number on the invitation. Configure branches, invite staff, register members, sell a plan, record payments and dues, follow up with leads, and view attendance and reports.                                                                                                              |
| Member CSV | Open Members and download the template to import profiles. Choose a branch and preview up to 50 rows before submitting. The server commits the batch together and rolls it back if a row fails. Export uses current filters and the staff account's branch access. Optional `plan`, `plan_end` and `due_rupees` columns carry over a running membership and an unpaid balance. The balance becomes an opening invoice without GST.                         |
| Check-in   | Create and pair a kiosk, open `/kiosk`, and scan its rotating QR from the member app. Staff can also scan the member QR or record a manual visit.                                                                                                                                                                                                 |
| Member     | Sign in with WhatsApp OTP, choose a gym or join with its code, and open the membership card. Enabled modules expose check-in, invoices, alerts and progress measurements.                                                                                                                                                                              |
| Hosting    | Route vendor and gym hosts to the frontend and API while retaining the original HTTP Host. For custom domains, configure DNS, TLS and hostname verification. Use `WEB_DIST_DIR` to serve the Vite build and deep links from Express.                                                                                                              |

For a real installation bootstrap a vendor with the `vendor:create-admin` CLI and enroll its authenticator. The console issues the owner invite on a verified gym host. The console also displays the invitation link once, so the operator can share it when messaging is unavailable.

## WhatsApp invoice notifications

New member-linked invoices queue a WhatsApp notification in the same transaction. The worker checks the member's current mobile number and consent before contacting Meta. Staff can record consent on the member profile, and members can opt in or out under **Account → WhatsApp invoices**. Changing the member's number clears the preference for the previous number. Walk-in invoices and historical invoices have no queued delivery.

1. In Meta WhatsApp Manager, approve a utility template in your chosen language. Use six positional body placeholders in this order: member name, gym name, invoice number, issue date, total, and balance. For example, use the body below and supply realistic sample values during approval.

   ```text
   Hello {{1}}, {{2}} issued invoice {{3}} on {{4}}. Total {{5}}. Balance due {{6}}. You can view the invoice in GymOS.
   ```

2. Configure the sender using the `WHATSAPP_*` variables in `.env.example`. Use a Meta token with the messaging permission and the approved template's exact name, language, and supported Graph API version. Keep the access token, app secret, and webhook verification token in the deployment secret store. The API and worker both need the same settings.
3. In Meta, subscribe to the WhatsApp `messages` webhook at the deployed HTTPS API origin plus `/api/v1/webhooks/whatsapp`. Use the same verification token. GymOS checks the raw request signature and matches the sender, recipient and message reference before applying delivery updates. [Meta webhook setup](https://developers.facebook.com/docs/graph-api/webhooks/getting-started) · [Meta WhatsApp Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)
4. Apply `db:migrate` and update any dedicated databases before restarting the API and worker. Open a member invoice to see its delivery status. Accepted, sent, delivered and read are separate states. The worker retries explicit rate limits and leaves ambiguous provider responses unconfirmed to avoid a duplicate send. Existing invoice and payment processing continues if WhatsApp delivery fails.

If staff sign-in returns an internal error after updating, verify the local API and PostgreSQL database are using the same schema version and run `npm --prefix backend run db:migrate`. Sign in again if the session has expired.

## Development shortcuts and privileged access

- `DEV_EXPOSE_OTP=true` returns a generated OTP in development so WhatsApp delivery is optional locally. The normal verification endpoint still checks the OTP. Production rejects this setting.
- `db:seed` provisions local demo accounts and a vendor without MFA. Production rejects seeding and requires vendor MFA.
- Development can use the primary runtime login for vendor access. Production requires a separate role. Both runtime roles use row-level security. The migration owner has PostgreSQL `BYPASSRLS` for administrative jobs.
- `RUN_WORKER_IN_PROCESS` changes where the worker runs. It does not change permissions. Keep the privileged migration and provision credentials out of the public API service where the deployment permits.
- Leave the real `.env` files and database connection strings out of version control and browser bundles.

## Checks and module status

```powershell
npm --prefix backend run typecheck
npm --prefix frontend run typecheck
npm --prefix mobile run typecheck
npm --prefix backend run format:check
npm --prefix backend test
npm --prefix backend run db:check-rls
npm --prefix backend run build
npm --prefix frontend run build
npm --prefix mobile run build -- --platform android
```

Run `npm --prefix backend run format` to format the maintained TypeScript, React, JSON and web files across all three packages. The shared Prettier configuration is in `backend/.prettierrc.json`. The dedicated integration test uses a separate disposable local database and the profile name `residency-test`.

Local integration tests cover PostgreSQL-backed tenant isolation, dedicated transfers, workout and nutrition journals, class waitlists, POS retry handling, coupon usage, Razorpay settlement and WhatsApp invoice delivery. Provider calls use mocks.

### Enable the new modules

Apply current migrations with `npm --prefix backend run db:migrate`. Update manually registered dedicated databases using the preparation command above and apply `db:rollout` for legacy profiles before restarting. Open the gym in the vendor console and choose **Turn on all plan modules**, or change modules one by one. New gyms start with optional modules off. Sign out and back in after changing module access. A gym may have modules explicitly disabled in its tenant checklist.

| Modules                                    | Available workflows                                                                                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Import and export                          | Preview and import members transactionally, with running memberships and opening balances. Filter and export a branch-scoped directory. Both actions have explicit permission gates.                                                    |
| Classes                                    | Schedule a branch session, view its roster, book or cancel in the app, and promote the next eligible waitlisted member. Mark who came from 30 minutes before the start, and review the last 30 days.                                                                          |
| Workouts, nutrition and personal training  | Assign trainers, build and revise workout or meal plans, reuse templates across members, manage exercises and foods, and review journals. Book personal training slots from a session pack without trainer or member clashes, and track commission per completed session. |
| Inventory, POS and expenses                | Track branch stock and adjustments, sell a cart with a GST invoice and payment, and record or void dated expenses.                                                                               |
| Campaigns, coupons and feedback            | Send in-app campaigns to opted-in members, apply expiry- and usage-limited membership coupons, and collect member ratings with branch-scoped NPS. Record who referred a new member and give the referrer extra days after the new member pays.                                                |
| Retention, advanced reports and engagement | Review at-risk members and the GST invoice register. Members see their individual visit streak and achievements. Run visit challenges with a leaderboard; members see each other by first name and initial.                                                                                 |
| Online payments                            | Pay outstanding invoices in the member app through a hosted Razorpay link. Signed events confirm settlement and conflicting captures appear in Payment review.                                   |

In the staff sidebar, open **Workouts** or **Nutrition**, search for a member, and select **Assign trainer** or **Assign plan**. Trainers can manage coaching only for assigned members in their branch scope. Use **Save as template** on an assigned plan and then **Templates** to apply the plan to one or more members. Edits preserve earlier journal entries.

In the member app or browser portal, use **Workouts** to log sets, reps and weight or create a personal workout. Use **Nutrition** to mark planned meals as eaten and record foods and water. The starter food catalog shows estimated values per portion.

The catalog workflows are in beta. The wider specification still includes member self-renewal and SaaS billing, WhatsApp campaigns, mobile push, hardware integrations, and store release.

### Razorpay checkout

Enable the Online Payments module and configure the gym's Razorpay key ID, key secret and webhook secret in the vendor console. Run the credential test. In Razorpay, use the gym's displayed webhook path under the deployed HTTPS API origin. Subscribe to `payment_link.paid`, `payment_link.cancelled` and `payment_link.expired`. Rotate webhook secrets after open checkout links settle. Test with Razorpay test credentials before configuring live keys. [Razorpay webhook documentation](https://razorpay.com/docs/webhooks/payment-links/)

The API opens one link for the outstanding balance. Desk collection waits for that checkout to close. An authenticated provider event with a matching captured amount updates the invoice. A captured payment that conflicts with the current balance goes to Payment review for manual reconciliation in Razorpay.

## Engineering rules

Keep tenant SQL in repositories and bind all inputs. Use `withTenant()`, explicit tenant predicates and tenant-aware joins. Enable and force RLS on each new `gym` table and use composite foreign keys. Put permission and entitlement checks on the backend. Keep controllers, services and repositories focused on their layer. Record sensitive mutations in the audit log. Use integer paise and tenant dates. Keep provider requests outside database transactions, enqueue after commit or through the transactional outbox, and make retries idempotent. Add forward-only migrations. Verify affected features against PostgreSQL, including tenant isolation and permission checks.
