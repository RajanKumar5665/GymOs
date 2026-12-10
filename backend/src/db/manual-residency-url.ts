import { config } from '../config';
import { AppError } from '../lib/errors';

const local = new Set(['localhost', '127.0.0.1', '[::1]']);

export function manualResidencyUrl(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.username !== 'gymos_app' ||
    !url.password ||
    !url.hostname ||
    url.hash ||
    !/^\/[A-Za-z0-9_-]+$/.test(url.pathname)
  ) {
    throw new AppError('VALIDATION_FAILED', 'Use a PostgreSQL URL with the gymos_app login and a database name');
  }
  const loopback = !config.isProd && local.has(url.hostname);
  const allowed = config.DEDICATED_DB_ALLOWED_HOSTS.split(',').map((host) => host.trim().toLowerCase());
  const host = url.hostname.toLowerCase();
  const port = url.port || '5432';
  if (!loopback && !allowed.includes(host + ':' + port) && !(port === '5432' && allowed.includes(host))) {
    throw new AppError(
      'VALIDATION_FAILED',
      'This database endpoint is not approved. Ask the infrastructure administrator to allow its host and port.',
    );
  }
  const tls = url.searchParams.getAll('sslmode');
  if (
    [...url.searchParams.keys()].some((key) => key !== 'sslmode') ||
    tls.length > 1 ||
    (!loopback && tls[0] !== 'verify-full') ||
    (loopback && tls.length && !['verify-full', 'disable'].includes(tls[0]!))
  ) {
    throw new AppError('VALIDATION_FAILED', 'Use sslmode=verify-full for a remote database');
  }
  return url.href;
}
