/**
 * The only way the web app talks to the API.
 *  - Access token lives in memory; refresh token is an HttpOnly cookie set by the API.
 *  - On 401 we refresh once and retry; concurrent requests share one refresh.
 */
import { gymApiBase } from './gym-path';
import type { ApiErrorBody, ErrorCode } from '@gymos/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
  }
}

type Surface = 'gym' | 'vendor';

let accessToken: string | null = null;
let surface: Surface = 'gym';
let refreshing: Promise<boolean> | null = null;
let onSessionLost: (() => void) | null = null;

export const session = {
  configure(s: Surface, lost: () => void) {
    surface = s;
    onSessionLost = lost;
  },
  set(token: string | null) {
    accessToken = token;
  },
  get token() {
    return accessToken;
  },
};

const apiBase = gymApiBase;
const refreshPath = () => apiBase + (surface === 'vendor' ? '/platform/auth/refresh' : '/admin/auth/refresh');

export async function tryRefresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(refreshPath(), { method: 'POST', credentials: 'include' });
      if (!res.ok) return false;
      const body = (await res.json()) as { data: { accessToken: string } };
      accessToken = body.data.accessToken;
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

interface Options {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  headers?: Record<string, string>;
  /** internal */
  retried?: boolean;
}

export async function request<T>(
  path: string,
  opts: Options = {},
): Promise<{ data: T; meta?: { nextCursor: string | null } }> {
  const compatiblePath = path.startsWith('/gym/') ? path.replace('/gym/', '/admin/') : path;
  const url = new URL(`${apiBase}${compatiblePath}`, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {}))
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));

  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    credentials: 'include',
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

  if (res.status === 401 && !opts.retried && !/\/auth\/(login|sign-in|refresh|set-password)/.test(path)) {
    if (await tryRefresh()) return request<T>(path, { ...opts, retried: true });
    accessToken = null;
    onSessionLost?.();
  }

  const text = await res.text();
  let body: unknown = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError(
        res.status,
        'INTERNAL_ERROR',
        'GymOS returned an unexpected response.',
        undefined,
        res.headers.get('x-request-id') ?? undefined,
      );
    }
  }
  if (!res.ok) {
    const err = (body as ApiErrorBody).error ?? { code: 'INTERNAL_ERROR', message: res.statusText };
    throw new ApiError(res.status, err.code, err.message, err.details, res.headers.get('x-request-id') ?? undefined);
  }
  return body as { data: T; meta?: { nextCursor: string | null } };
}

export const api = {
  get: async <T>(path: string, query?: Options['query']) => (await request<T>(path, { query })).data,
  page: <T>(path: string, query?: Options['query']) => request<T[]>(path, { query }),
  post: async <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
    (await request<T>(path, { method: 'POST', body: body ?? {}, headers })).data,
  put: async <T>(path: string, body?: unknown) => (await request<T>(path, { method: 'PUT', body })).data,
  patch: async <T>(path: string, body?: unknown) => (await request<T>(path, { method: 'PATCH', body })).data,
  del: async <T>(path: string) => (await request<T>(path, { method: 'DELETE' })).data,
};

/** New key per user action – retries of the same action reuse it. */
export const newIdempotencyKey = () => crypto.randomUUID();

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const fields = (err.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors;
    const first = fields && Object.entries(fields)[0];
    return first ? `${first[0]}: ${first[1]?.[0]}` : err.message;
  }
  return err instanceof Error ? err.message : 'Something went wrong';
}
