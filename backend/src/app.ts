/** Express app factory (no listen) – used by server.ts and tests. */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { config } from './config';
import { getPool, getVendorPool } from './db/pool';
import { logger } from './lib/logger';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { apiLimiter } from './middleware/rate-limit';
import { resolveTenantFromHost } from './middleware/tenant';
import { publicRoute } from './middleware/auth';
import { ok } from './lib/http';
import { attendanceRouter, kioskRouter } from './modules/attendance/attendance.routes';
import {
  authRouter,
  memberAuthRouter,
  platformAuthRouter,
  staffAuthRouter,
  vendorAuthRouter,
} from './modules/auth/auth.routes';
import { automationsRouter } from './modules/automations/automations.routes';
import { billingRouter } from './modules/billing/billing.routes';
import { branchesRouter } from './modules/branches/branches.routes';
import { memberClassesRouter, staffClassesRouter } from './modules/classes/classes.routes';
import { expensesRouter } from './modules/expenses/expenses.routes';
import { memberFeedbackRouter, staffFeedbackRouter } from './modules/feedback/feedback.routes';
import { memberChallengesRouter, staffChallengesRouter } from './modules/challenges/challenges.routes';
import { memberTrainingRouter, staffTrainingRouter } from './modules/training/training.routes';
import { memberCoachingRouter, staffCoachingRouter } from './modules/coaching/coaching.routes';
import { insightsRouter } from './modules/insights/insights.routes';
import { inventoryRouter, posRouter } from './modules/commerce/commerce.routes';
import { couponsRouter, memberCampaignRouter, staffCampaignRouter } from './modules/promotions/promotions.routes';
import { referralsRouter } from './modules/referrals/referrals.routes';
import {
  memberCheckoutRouter,
  onlinePaymentsRouter,
  razorpayWebhookRouter,
} from './modules/online-payments/online-payments.routes';
import {
  staffInvoiceWhatsApp,
  memberInvoiceWhatsApp,
  whatsappWebhook,
} from './modules/invoice-whatsapp/invoice-whatsapp.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import { leadsRouter } from './modules/leads/leads.routes';
import { masterListRouter, masterTemplateRouter } from './modules/master-lists/master-lists.routes';
import { memberRouter } from './modules/member-app/member-app.routes';
import { membersRouter } from './modules/members/members.routes';
import { membershipsRouter } from './modules/memberships/memberships.routes';
import { onboardingRouter } from './modules/onboarding/onboarding.routes';
import { plansRouter } from './modules/plans/plans.routes';
import { progressRouter } from './modules/progress/progress.routes';
import { residencyRouter } from './modules/residency/residency.routes';
import { settingsRouter } from './modules/settings/settings.routes';
import { staffRouter } from './modules/staff/staff.routes';
import { vendorRouter } from './modules/vendor/vendor.routes';
import { tenantLookup } from './modules/platform/tenant-lookup.repo';

export function buildApiRouter(): Router {
  const api = Router();
  api.get('/health', publicRoute(), (_req, res) => {
    res.json({
      data: {
        ok: true,
        ...(config.isProd ? { configured: true, whatsappConfigured: Boolean(config.WHATSAPP_ACCESS_TOKEN) } : {}),
      },
    });
  });

  api.get('/ready', publicRoute(), async (_req, res) => {
    try {
      const probe = { text: 'SELECT 1 FROM platform.tenants LIMIT 0', query_timeout: 3000 };
      const checks = await Promise.all(
        [getPool(), getVendorPool()].map((pool) =>
          pool.query({
            ...probe,
            text: config.isProd
              ? "SELECT current_user AS login, rolsuper OR rolbypassrls AS elevated FROM pg_roles WHERE rolname=current_user AND has_table_privilege(current_user, 'platform.tenants', 'SELECT')"
              : probe.text,
          }),
        ),
      );
      if (
        config.isProd &&
        checks.some(
          (result, index) =>
            result.rows[0]?.elevated !== false || result.rows[0]?.login !== ['gymos_app', 'gymos_vendor'][index],
        )
      ) {
        res.status(503).json({ data: { ok: false } });
        return;
      }
      const ready =
        !config.isProd ||
        config.apiOnly ||
        [config.WEB_DIST_DIR, config.MEMBER_WEB_DIST_DIR].every(
          (dir) => !dir || existsSync(resolve(dir, 'index.html')),
        );
      res.status(ready ? 200 : 503).json({ data: { ok: ready } });
    } catch {
      res.status(503).json({ data: { ok: false } });
    }
  });
  api.get('/public/portal', publicRoute(), (req, res) => {
    ok(res, {
      operator: req.isVendorHost,
      gym: req.hostTenant?.slug ?? null,
      base: req.headers.host?.split(':')[0] === config.APP_BASE_DOMAIN,
      configured: true,
    });
  });
  api.get('/public/config', publicRoute(), (_req, res) => {
    ok(res, { baseDomain: config.APP_BASE_DOMAIN });
  });
  api.use('/auth', authRouter);
  api.use('/vendor/auth', vendorAuthRouter);
  api.use('/vendor', vendorRouter);
  api.use('/platform/auth', platformAuthRouter);
  api.use('/platform', onboardingRouter);
  api.use('/platform', residencyRouter);
  api.use('/platform', masterTemplateRouter);
  api.use('/platform', vendorRouter);
  api.use('/admin/auth', staffAuthRouter);
  api.use('/me/auth', memberAuthRouter);
  api.use('/webhooks/razorpay', razorpayWebhookRouter);
  api.use('/webhooks/whatsapp', whatsappWebhook);
  api.get('/public/gym', publicRoute(), (req, res) => {
    const tenant = req.hostTenant;
    const visible = tenant && ['ACTIVE', 'TRIAL', 'PAST_DUE'].includes(tenant.status);
    ok(res, visible ? { name: tenant.name, slug: tenant.slug, gymCode: tenant.gymCode } : null);
  });

  // Gym web (owner + staff)
  const staff = Router();
  staff.use(dashboardRouter);
  staff.use('/branches', branchesRouter);
  staff.use('/classes', staffClassesRouter);
  staff.use('/expenses', expensesRouter);
  staff.use('/feedback', staffFeedbackRouter);
  staff.use('/coaching', staffCoachingRouter);
  staff.use('/training', staffTrainingRouter);
  staff.use('/challenges', staffChallengesRouter);
  staff.use('/insights', insightsRouter);
  staff.use('/inventory', inventoryRouter);
  staff.use('/pos', posRouter);
  staff.use('/campaigns', staffCampaignRouter);
  staff.use('/coupons', couponsRouter);
  staff.use('/referrals', referralsRouter);
  staff.use('/online-payments', onlinePaymentsRouter);
  staff.use('/invoice-whatsapp', staffInvoiceWhatsApp);
  staff.use('/staff', staffRouter);
  staff.use('/members', membersRouter);
  staff.use('/membership-plans', plansRouter);
  staff.use(membershipsRouter);
  staff.use(billingRouter);
  staff.use(attendanceRouter);
  staff.use(progressRouter);
  staff.use('/leads', leadsRouter);
  staff.use('/automations', automationsRouter);
  staff.use('/settings', settingsRouter);
  staff.use('/master-lists', masterListRouter);
  api.use(['/admin', '/gym'], staff);

  // Member mobile app + entrance kiosk
  api.use(['/me', '/member'], memberRouter);
  api.use(['/me', '/member'], memberCheckoutRouter);
  api.use(['/me/classes', '/member/classes'], memberClassesRouter);
  api.use(['/me/feedback', '/member/feedback'], memberFeedbackRouter);
  api.use(['/me/coaching', '/member/coaching'], memberCoachingRouter);
  api.use(['/me/training', '/member/training'], memberTrainingRouter);
  api.use(['/me/challenges', '/member/challenges'], memberChallengesRouter);
  api.use(['/me/campaigns', '/member/campaigns'], memberCampaignRouter);
  api.use(['/me/invoice-whatsapp', '/member/invoice-whatsapp'], memberInvoiceWhatsApp);
  api.use('/kiosk', kioskRouter);
  return api;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind ALB / CloudFront / Vite proxy

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
      serializers: {
        req: (req: { method?: string; url?: string }) => ({
          method: req.method,
          path: req.url?.split('?')[0]?.replace(/(\/(?:invitations|invite)\/)[^/]+/g, '$1[redacted]'),
        }),
        res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  );
  app.use(
    helmet({
      xFrameOptions: { action: 'deny' },
      strictTransportSecurity: config.isProd,
      contentSecurityPolicy: {
        directives: { frameAncestors: ["'none'"], upgradeInsecureRequests: config.isProd ? [] : null },
      },
    }),
  );
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || config.corsOrigins.some((re) => re.test(origin))),
      credentials: true,
      exposedHeaders: ['x-request-id'],
    }),
  );
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        if (
          req.url?.startsWith('/api/v1/webhooks/razorpay/') ||
          /^\/api\/v1\/webhooks\/whatsapp\/?(?:\?|$)/.test(req.url ?? '')
        ) {
          (req as express.Request).rawWebhookBody = Buffer.from(buf);
        }
      },
    }),
  );
  app.use(cookieParser());
  app.use('/api', apiLimiter);
  // Resolve free portals through the same primary-domain registry used by custom domains.
  app.use((req, res, next) => {
    const scoped = /^\/api\/g\/([a-z][a-z0-9-]*[a-z0-9])\/(v1\/.*)$/.exec(req.url);
    if (!scoped) return next();
    if (
      req.headers.host !== config.APP_BASE_DOMAIN ||
      !config.APP_BASE_DOMAIN.endsWith('.vercel.app') ||
      !/^v1\/(?:public|admin|gym|auth|kiosk)(?:\/|\?|$)/.test(scoped[2]!)
    ) {
      return res.status(404).end();
    }
    req.headers.host = scoped[1] + '.' + config.APP_BASE_DOMAIN;
    req.url = '/api/' + scoped[2];
    next();
  });
  app.use(resolveTenantFromHost);

  app.use(['/api/v1/vendor', '/api/v1/platform', '/vendor-console'], (req, res, next) => {
    if (!req.isVendorHost)
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Use the operator console address.' } });
    next();
  });
  app.use(['/admin', '/invite', '/kiosk'], (req, res, next) => {
    if (!req.hostTenant) return res.status(404).send('Use the registered gym address.');
    next();
  });
  app.use('/api/v1', buildApiRouter());
  if (config.apiOnly) {
    app.use(notFoundHandler);
    app.use(errorHandler);
    return app;
  }

  const memberWeb = resolve(config.MEMBER_WEB_DIST_DIR);
  app.get(['/member-app', '/member-app/', '/member-app/index.html'], (req, res) => {
    if (req.hostTenant || req.isVendorHost) {
      const port = config.isProd ? '' : (req.get('Host')?.match(/:\d{1,5}$/)?.[0] ?? '');
      const origin = (config.isProd || req.secure ? 'https://' : 'http://') + config.APP_BASE_DOMAIN + port;
      const url = new URL('/member-app/', origin);
      if (typeof req.query.gym === 'string' && /^[A-Z0-9]{6}$/i.test(req.query.gym)) {
        url.searchParams.set('gym', req.query.gym.toUpperCase());
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(url.href);
    }
    res.setHeader('Cache-Control', 'no-cache');
    if (!existsSync(resolve(memberWeb, 'index.html'))) {
      return res
        .status(503)
        .type('text/plain')
        .send(
          config.isProd
            ? 'The member portal is currently unavailable.'
            : 'Build the member portal with npm --prefix mobile run build:web.',
        );
    }
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
    return res.sendFile('index.html', { root: memberWeb });
  });
  app.use('/member-app', express.static(memberWeb, { index: false, redirect: false }));

  if (config.WEB_DIST_DIR) {
    const web = resolve(config.WEB_DIST_DIR);
    app.get('/embed', async (req, res, next) => {
      const tenant = req.hostTenant;
      if (
        !tenant ||
        !['ACTIVE', 'TRIAL', 'PAST_DUE'].includes(tenant.status) ||
        (await tenantLookup.primaryDomain(tenant.id))?.kind !== 'EMBED'
      )
        return next();
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
      );
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile('index.html', { root: web });
    });
    app.use(express.static(web, { index: false }));
    app.get(/^(?!\/api(?:\/|$)|\/embed(?:\/|$)|\/member-app(?:\/|$)).*$/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile('index.html', { root: web });
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
