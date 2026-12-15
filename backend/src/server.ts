import { createApp } from './app';
import { config } from './config';
import { closePool } from './db/pool';
import { startWorker, stopWorker } from './jobs/worker';
import { logger } from './lib/logger';

const app = createApp();
const server = app.listen({ port: config.PORT, host: config.BIND_ADDRESS }, () => {
  logger.info(`🏋️  GymOS API listening on http://localhost:${config.PORT}/api/v1  (${config.NODE_ENV})`);
});

if (config.RUN_WORKER_IN_PROCESS) startWorker();

async function shutdown(signal: string) {
  logger.info(`${signal} received – shutting down`);
  stopWorker();
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
