import { sql, type Db } from './sql';

interface DisplayIdentity {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
}

export async function displayIdentities(db: Db, ids: (string | null)[]) {
  const identityIds = [...new Set(ids.filter((id): id is string => !!id))];
  if (!identityIds.length) return new Map<string, DisplayIdentity>();
  const people = await (db.control ?? db).many<DisplayIdentity>(
    sql`
    SELECT id, full_name AS "fullName", email::text, phone FROM platform.identities WHERE id = ANY($1::uuid[])`,
    [identityIds],
  );
  return new Map(people.map((person) => [person.id, person]));
}
