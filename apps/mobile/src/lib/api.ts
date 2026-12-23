import Constants from 'expo-constants';
import { API_URL } from './env';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

let tokenProvider: () => Promise<string | null> = async () => null;
export function setTokenProvider(fn: () => Promise<string | null>) {
  tokenProvider = fn;
}

let onUnauthenticated: () => void = () => {};
/** Called when the API refuses the sign-in (expired or invalid token). */
export function setUnauthenticatedHandler(fn: () => void) {
  onUnauthenticated = fn;
}

const appVersion = Constants.expoConfig?.version ?? '0.0.0';

function newKey(): string {
  // RFC 4122 v4 from Math.random is fine for idempotency keys (uniqueness, not secrecy).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** The app talks only to the MERA API. Writes carry an idempotency key so retries are safe. */
export async function api<T>(
  method: string,
  path: string,
  body?: unknown,
  idempotencyKey?: string,
): Promise<T> {
  const token = await tokenProvider();
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-app-version': appVersion };
  if (token) headers.authorization = `Bearer ${token}`;
  if (method !== 'GET') headers['idempotency-key'] = idempotencyKey ?? newKey();
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (res.status === 401 && token) onUnauthenticated();
  if (!res.ok)
    throw new ApiError(
      res.status,
      json?.error?.code ?? 'error',
      json?.error?.message ?? 'Request failed',
      json?.error?.details,
    );
  return json as T;
}
