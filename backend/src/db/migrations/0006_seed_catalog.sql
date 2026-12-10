-- 0006 – module catalog and default SaaS plans (idempotent).

INSERT INTO platform.module_catalog (key, name, release_state, sort_order) VALUES
  ('dashboard',        'Dashboard',            'GA',          10),
  ('branches',         'Branches',             'GA',          20),
  ('staff',            'Staff & Roles',        'GA',          30),
  ('members',          'Members',              'GA',          40),
  ('memberships',      'Memberships',          'GA',          50),
  ('billing',          'Billing',              'GA',          60),
  ('attendance',       'Attendance',           'GA',          70),
  ('leads',            'Leads',                'GA',          80),
  ('automations',      'Automations',          'BETA',        90),
  ('data_io',          'Import / Export',      'COMING_SOON', 100),
  ('reports',          'Reports',              'BETA',        110),
  ('settings',         'Settings',             'GA',          120),
  ('online_payments',  'Online Payments',      'COMING_SOON', 130),
  ('workouts',         'Workouts',             'COMING_SOON', 140),
  ('progress',         'Progress',             'BETA',        150),
  ('training',         'Personal Training',    'COMING_SOON', 160),
  ('diet',             'Diet',                 'COMING_SOON', 170),
  ('classes',          'Classes',              'COMING_SOON', 180),
  ('campaigns',        'Campaigns',            'COMING_SOON', 190),
  ('pos',              'POS & Products',       'COMING_SOON', 200),
  ('inventory',        'Inventory',            'COMING_SOON', 210),
  ('expenses',         'Expenses',             'COMING_SOON', 220),
  ('feedback',         'Feedback',             'COMING_SOON', 230),
  ('coupons',          'Coupons & Referrals',  'COMING_SOON', 240),
  ('retention',        'Retention',            'COMING_SOON', 250),
  ('advanced_reports', 'Advanced Reports',     'COMING_SOON', 260),
  ('engagement',       'Engagement',           'COMING_SOON', 270)
ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order;

INSERT INTO platform.subscription_plans (code, name, price_paise, interval, sort_order) VALUES
  ('BASIC',    'Basic',     99900, 'MONTH', 10),
  ('GROWTH',   'Growth',   199900, 'MONTH', 20),
  ('BUSINESS', 'Business', 399900, 'MONTH', 30)
ON CONFLICT (code) DO NOTHING;

-- Basic modules
INSERT INTO platform.plan_modules (plan_id, module_key)
SELECT p.id, m.key FROM platform.subscription_plans p
CROSS JOIN unnest(ARRAY['dashboard','branches','staff','members','memberships','billing','attendance',
                        'leads','automations','data_io','reports','settings','workouts','progress','expenses']) AS m(key)
WHERE p.code IN ('BASIC','GROWTH','BUSINESS')
ON CONFLICT DO NOTHING;

-- Growth adds
INSERT INTO platform.plan_modules (plan_id, module_key)
SELECT p.id, m.key FROM platform.subscription_plans p
CROSS JOIN unnest(ARRAY['online_payments','training','diet','classes','campaigns','pos','inventory','feedback','coupons']) AS m(key)
WHERE p.code IN ('GROWTH','BUSINESS')
ON CONFLICT DO NOTHING;

-- Business adds
INSERT INTO platform.plan_modules (plan_id, module_key)
SELECT p.id, m.key FROM platform.subscription_plans p
CROSS JOIN unnest(ARRAY['retention','advanced_reports','engagement']) AS m(key)
WHERE p.code = 'BUSINESS'
ON CONFLICT DO NOTHING;

INSERT INTO platform.plan_limits (plan_id, limit_key, value)
SELECT p.id, l.key, CASE p.code WHEN 'BASIC' THEN l.basic WHEN 'GROWTH' THEN l.growth ELSE l.business END
FROM platform.subscription_plans p
CROSS JOIN (VALUES
  ('max_members',        300,  1000, -1),
  ('max_branches',         1,     2,  5),
  ('max_staff',            3,    10, -1),
  ('max_kiosks',           1,     3, 10),
  ('wa_messages_month',  500,  2000, 10000),
  ('sms_messages_month', 200,  1000, 5000)
) AS l(key, basic, growth, business)
WHERE p.code IN ('BASIC','GROWTH','BUSINESS')
ON CONFLICT DO NOTHING;
