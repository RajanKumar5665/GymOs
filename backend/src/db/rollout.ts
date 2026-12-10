import { config } from '../config';
import { migrate } from './migrate';

async function rollout() {
  if (!config.MIGRATION_DATABASE_URL) throw new Error('Set the shared migration connection string');
  const databases = new Map([['shared', config.MIGRATION_DATABASE_URL]]);
  for (const [name, profile] of config.residencyProfiles) {
    if (!profile.provisioningUrl) throw new Error(`Missing the migration login for profile ${name}`);
    databases.set(name, profile.provisioningUrl);
  }
  for (const [name, database] of databases) {
    try {
      console.log(`Migrating ${name}`);
      await migrate(database);
    } catch {
      throw new Error(`Migration failed for ${name}`);
    }
  }
}

rollout().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Residency rollout failed');
  process.exitCode = 1;
});
