import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { databaseConnections } from './src/config/database';

// Tests run against the real Postgres test DB (docs/rules/testing.md – never mock the database).
if (existsSync('.env')) process.loadEnvFile('.env');
const connections = databaseConnections(process.env);
const testDb = process.env.TEST_DATABASE_NAME ?? 'gymos_test';
const withDb = (url = '') => {
  const u = new URL(url);
  u.pathname = `/${testDb}`;
  return u.toString();
};

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false, // one DB, sequential files
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: withDb(process.env.DATABASE_URL),
      ...(connections.vendor ? { VENDOR_DATABASE_URL: withDb(connections.vendor) } : {}),
      MIGRATION_DATABASE_URL: withDb(connections.migration),
      DEV_EXPOSE_OTP: 'true',
      RUN_WORKER_IN_PROCESS: 'false',
      APP_BASE_DOMAIN: 'localhost',
      WHATSAPP_PHONE_NUMBER_ID: '100001',
      WHATSAPP_ACCESS_TOKEN: 'gymos-test-whatsapp-token',
      WHATSAPP_APP_SECRET: 'gymos-test-whatsapp-secret',
      WHATSAPP_VERIFY_TOKEN: 'gymos-test-whatsapp-verify',
      WHATSAPP_GRAPH_VERSION: 'v27.0',
      WHATSAPP_INVOICE_TEMPLATE: 'gymos_invoice_issued_test',
      WHATSAPP_INVOICE_LANGUAGE: 'en',
    },
  },
});
