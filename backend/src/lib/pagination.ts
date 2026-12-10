/** Keyset pagination: cursor = base64url(JSON [createdAtISO, id]). */
import { AppError } from './errors';

export interface Cursor {
  createdAt: string;
  id: string;
}

export function encodeCursor(row: { createdAt: string | Date; id: string } | undefined): string | null {
  if (!row) return null;
  const createdAt = row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt;
  return Buffer.from(JSON.stringify([createdAt, row.id])).toString('base64url');
}

export function decodeCursor(cursor: string | undefined): Cursor | null {
  if (!cursor) return null;
  try {
    const [createdAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [string, string];
    if (typeof createdAt !== 'string' || typeof id !== 'string') throw new Error();
    return { createdAt, id };
  } catch {
    throw new AppError('VALIDATION_FAILED', 'Invalid cursor');
  }
}

/** Given limit+1 rows, return the page and next cursor. */
export function toPage<T extends { createdAt: string | Date; id: string }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  return { data, meta: { nextCursor: hasMore ? encodeCursor(data[data.length - 1]) : null } };
}
