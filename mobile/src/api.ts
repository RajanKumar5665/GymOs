import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const browser = Platform.OS === 'web';
const standaloneLocal = browser && __DEV__ && ['localhost', '127.0.0.1'].includes(globalThis.location.hostname);
const baseUrl = (
  browser
    ? (process.env.EXPO_PUBLIC_WEB_API_URL ??
      (standaloneLocal ? `http://${globalThis.location.hostname}:4000/api/v1` : '/api/v1'))
    : (process.env.EXPO_PUBLIC_API_URL ?? 'https://api.gymos.in/api/v1')
).replace(/\/$/, '');
const tokenKey = 'gymos.member.refresh';
let accessToken: string | undefined;
let refreshInFlight: Promise<boolean> | undefined;

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
}

export interface Gym {
  tenantId: string;
  name: string;
  kind: 'MEMBER' | 'STAFF';
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function send<T>(
  path: string,
  payload?: unknown,
  method: Method = payload === undefined ? 'GET' : 'POST',
): Promise<T> {
  const response = await fetch(baseUrl + path, {
    method,
    ...(browser ? { credentials: 'include' as const } : {}),
    headers: {
      Accept: 'application/json',
      ...(!browser ? { 'X-Client': 'mobile' } : {}),
      ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body)
    throw new ApiError(response.status, body?.error?.message ?? 'GymOS could not load this request.');
  return body.data as T;
}

export async function saveSession(tokens: Tokens) {
  if (!browser && tokens.refreshToken) await SecureStore.setItemAsync(tokenKey, tokens.refreshToken);
  accessToken = tokens.accessToken;
}

export async function clearSession() {
  accessToken = undefined;
  if (!browser) await SecureStore.deleteItemAsync(tokenKey);
}

async function refresh() {
  const refreshToken = browser ? null : await SecureStore.getItemAsync(tokenKey);
  if (!browser && !refreshToken) return false;
  try {
    await saveSession(await send<Tokens>('/me/auth/refresh', refreshToken ? { refreshToken } : {}, 'POST'));
    return true;
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    await clearSession();
    return false;
  }
}

export function restoreSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    const locks = browser ? globalThis.navigator?.locks : undefined;
    return locks ? await locks.request('gymos-member-refresh', refresh) : refresh();
  })().finally(() => {
    refreshInFlight = undefined;
  });
  return refreshInFlight;
}

export async function request<T>(path: string, payload?: unknown, method?: Method): Promise<T> {
  try {
    return await send<T>(path, payload, method);
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      error.status !== 401 ||
      path.startsWith('/me/auth/') ||
      !(await restoreSession())
    )
      throw error;
    return send<T>(path, payload, method);
  }
}

export async function signOut() {
  const refreshToken = browser ? null : await SecureStore.getItemAsync(tokenKey);
  try {
    if (browser || refreshToken) await send('/me/auth/sign-out', refreshToken ? { refreshToken } : {}, 'POST');
  } finally {
    await clearSession();
  }
}
