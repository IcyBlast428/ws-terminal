import type { SessionConfig, SessionInfo } from './types.js';

let onUnauthorized: (() => void) | undefined;

export function onSessionExpired(handler: () => void) {
  onUnauthorized = handler;
}

export function requestLogin() {
  onUnauthorized?.();
}

export function statusOf(error: unknown) {
  return error instanceof Error && 'status' in error ? error.status : undefined;
}

export function requestError(status: number, message?: string) {
  if (status === 401) requestLogin();
  return Object.assign(new Error(message || `请求失败 (${status})`), { status });
}

export async function request(url: string, options: RequestInit = {}) {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store', ...options });
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw error;
    throw Object.assign(new Error('网络连接失败'), { kind: 'network' });
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw requestError(response.status, body?.error);
  }
  return response;
}

export async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await request(url, options);
  return response.json();
}

interface AuditEntry {
  time: string;
  node: string;
  event: string;
  remoteAddress?: string;
  path?: string;
  sessionId?: string;
  newPath?: string;
}

export function api(url: '/api/session'): Promise<Partial<SessionConfig>>;
export function api(url: '/api/audit'): Promise<{ items: AuditEntry[] }>;
export function api(url: '/api/terminals'): Promise<{ sessions: SessionInfo[] }>;
export function api(url: `/api/terminals?${string}`, options: RequestInit): Promise<unknown>;
export function api(url: string, options?: RequestInit): Promise<unknown> {
  return requestJson(url, options);
}
