function roleUrl(base: string, username: string, password: string, database?: string) {
  const url = new URL(base);
  url.searchParams.delete('user');
  url.searchParams.delete('password');
  url.username = username;
  // Encode explicitly since URL.password preserves literal percent escapes.
  url.password = encodeURIComponent(password);
  if (database) {
    url.searchParams.delete('database');
    url.searchParams.delete('dbname');
    url.pathname = `/${database}`;
  }
  return url.toString();
}

type DatabaseEnvironment = Partial<
  Record<
    | 'DATABASE_URL'
    | 'DATABASE_ADMIN_URL'
    | 'MIGRATION_DATABASE_URL'
    | 'VENDOR_DATABASE_URL'
    | 'DATABASE_ADMIN_PASSWORD'
    | 'DATABASE_OWNER_PASSWORD'
    | 'DATABASE_VENDOR_PASSWORD',
    string
  >
>;

export function databaseConnections(env: DatabaseEnvironment) {
  const primary = env.DATABASE_URL;
  return {
    admin:
      env.DATABASE_ADMIN_URL ??
      (primary && env.DATABASE_ADMIN_PASSWORD
        ? roleUrl(primary, 'postgres', env.DATABASE_ADMIN_PASSWORD, 'postgres')
        : undefined),
    migration:
      env.MIGRATION_DATABASE_URL ??
      (primary && env.DATABASE_OWNER_PASSWORD
        ? roleUrl(primary, 'gymos_owner', env.DATABASE_OWNER_PASSWORD)
        : undefined),
    vendor:
      env.VENDOR_DATABASE_URL ??
      (primary && env.DATABASE_VENDOR_PASSWORD
        ? roleUrl(primary, 'gymos_vendor', env.DATABASE_VENDOR_PASSWORD)
        : undefined),
  };
}

export function dedicatedProvisioningUrl(servingUrl: string, password: string) {
  return roleUrl(servingUrl, 'gymos_owner', password);
}
