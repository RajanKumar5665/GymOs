/** Stand-alone worker process (production: run 1+ of these next to the API). */
import { closePool } from './db/pool';
import { startWorker, stopWorker } from './jobs/worker';
import { logger } from './lib/logger';

startWorker();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    logger.info(`${signal} – stopping worker`);
    stopWorker();
    await closePool();
    process.exit(0);
  });
}
