import { Platform } from 'react-native';
import { API_BASE_URL, SECURE_STORE_KEYS } from '@/constants';
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system';
import { useAuthStore } from '@/stores/auth.store';
import { isIOSWeb } from '@/utils/web-platform';
import { handlePaymentRequired, isPaymentRequiredError } from '@/lib/billing-redirect';

export type DownloadMimeType =
  | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  | 'application/pdf'
  | 'application/zip'
  | 'application/json'
  | 'application/xml'
  | 'text/xml'
  | 'text/csv';

export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown[];
  constructor(code: string, message: string, status: number, details?: unknown[]) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

interface ApiResponse<T> {
  success: boolean;
  data: T;
  meta?: { page: number; limit: number; total: number; totalPages: number };
  error?: { code: string; message: string; details?: unknown[] };
}

let isRefreshing = false;
type QueueFn = (token: string | null) => void;
let failedQueue: QueueFn[] = [];
const processQueue = (token: string | null) => {
  failedQueue.forEach((cb) => cb(token));
  failedQueue = [];
};

let refreshTimer: ReturnType<typeof setTimeout> | null = null;

function webCredentials(): RequestInit {
  return Platform.OS === 'web' ? { credentials: 'include' as RequestCredentials } : {};
}

function parseAccessTokenExpiryMs(token: string): number | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const padded = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = globalThis.atob(padded);
    const payload = JSON.parse(json) as { exp?: number };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Refresh ~60s before access JWT expiry so the member is not signed out. */
export function scheduleAccessTokenRefresh(accessToken: string): void {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  const expiryMs = parseAccessTokenExpiryMs(accessToken);
  if (!expiryMs) return;
  const delay = Math.max(expiryMs - Date.now() - 60_000, 5_000);
  refreshTimer = setTimeout(() => {
    void (async () => {
      if (isRefreshing) return;
      isRefreshing = true;
      try {
        const next = await refreshAccessToken();
        isRefreshing = false;
        processQueue(next);
        if (!next) {
          await useAuthStore.getState().logout();
        }
      } catch {
        isRefreshing = false;
        processQueue(null);
      }
    })();
  }, delay);
}

export function clearScheduledAccessTokenRefresh(): void {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

/**
 * Auth endpoints that should NEVER trigger a token refresh cycle.
 * `/auth/me` is intentionally excluded - it's a protected endpoint that
 * must be retryable with a refreshed token (otherwise tab duplication /
 * page reload with an expired access token causes premature sign-out).
 * `/auth/accept-invite` also needs refresh for the same reason.
 */
const NO_REFRESH_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/register', '/auth/forgot', '/auth/reset'];
const shouldSkipRefresh = (path: string) => NO_REFRESH_PATHS.some((p) => path.includes(p));

function throwApiError(
  status: number,
  error?: { code?: string; message?: string; details?: unknown[] },
): never {
  const err = new ApiError(
    error?.code ?? 'ERROR',
    error?.message ?? 'Request failed',
    status,
    error?.details,
  );
  if (isPaymentRequiredError(err)) {
    handlePaymentRequired(err.message);
  }
  throw err;
}

const DEFAULT_FETCH_TIMEOUT_MS = 45_000;

/** Abort hung API calls so mutations do not spin for minutes (local Neon/Redis stalls). */
async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = DEFAULT_FETCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const external = init.signal;
  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onExternalAbort);
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError(
        'TIMEOUT',
        'The server did not respond in time. Check that the backend is running, then try again.',
        0,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', onExternalAbort);
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const accessToken = await SecureStore.getItemAsync(SECURE_STORE_KEYS.ACCESS_TOKEN);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string>),
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let res: Response;
  try {
    // FIX (MOB-H6): On web, include credentials so httpOnly cookies are sent.
    res = await fetchWithTimeout(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
      ...webCredentials(),
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      'NETWORK_ERROR',
      'Unable to reach the API at localhost:4000. Is `pnpm run dev` still running (backend + web)?',
      0,
    );
  }
  const body: ApiResponse<T> = await res.json().catch(() => ({ success: false, data: null as T }));

  if (res.status === 401 && !shouldSkipRefresh(path)) {
    // Try refresh once (also applies to /auth/me - otherwise tab duplication
    // with an expired access token causes a premature sign-out).
    if (!isRefreshing) {
      isRefreshing = true;
      try {
        const newToken = await refreshAccessToken();
        isRefreshing = false;
        processQueue(newToken);
        if (newToken) {
          headers.Authorization = `Bearer ${newToken}`;
          const retryRes = await fetchWithTimeout(`${API_BASE_URL}${path}`, { ...init, headers, ...webCredentials() });
          const retryBody: ApiResponse<T> = await retryRes.json();
          if (!retryRes.ok || !retryBody.success) {
            throwApiError(retryRes.status, retryBody.error);
          }
          return retryBody.data;
        }
        await useAuthStore.getState().logout();
        throw new ApiError('SESSION_EXPIRED', 'Session expired. Please login again.', 401);
      } catch (refreshErr) {
        // FIX (MOB-C1): Flush the queue BEFORE logging out so queued requests
        // reject instead of hanging forever.
        isRefreshing = false;
        processQueue(null);
        // FIX (MOB-C2): Only logout if the error is actually a refresh failure
        // (token expired). If refresh succeeded but the retry itself returned
        // an ApiError (403/422/500), rethrow that error - don't force-logout.
        if (refreshErr instanceof ApiError && refreshErr.status !== 401) {
          throw refreshErr;
        }
        await useAuthStore.getState().logout();
        throw new ApiError('SESSION_EXPIRED', 'Session expired. Please login again.', 401);
      }
    } else {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          isRefreshing = false;
          processQueue(null);
          reject(
            new ApiError(
              'TIMEOUT',
              'Session refresh timed out. Reload the page or sign in again, then retry payment.',
              0,
            ),
          );
        }, DEFAULT_FETCH_TIMEOUT_MS);
        failedQueue.push((token) => {
          clearTimeout(timer);
          if (!token) return reject(new ApiError('SESSION_EXPIRED', 'Session expired', 401));
          apiFetch<T>(path, { ...init, headers: { ...headers, Authorization: `Bearer ${token}` } })
            .then(resolve)
            .catch(reject);
        });
      });
    }
  }

  if (!res.ok || !body.success) {
    throwApiError(res.status, body.error);
  }
  return body.data;
}

export interface ApiListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  /** Stock summary page 1: aggregate on-hand units across warehouses. */
  totalOnHandUnits?: number;
}

/**
 * FIX (MOB-H3/NR-10): Give apiFetchList the same refresh/retry path as apiFetch
 * so paginated list screens survive an expired access token. NR-10: the refresh
 * now goes through the SHARED isRefreshing/failedQueue mutex (previously
 * apiFetchList called refreshAccessToken() directly, so concurrent list calls
 * at token expiry fired parallel /auth/refresh requests - the loser submitted a
 * consumed refresh token and could invalidate the session).
 */
export async function apiFetchList<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ data: T[]; meta: ApiListMeta }> {
  const accessToken = await SecureStore.getItemAsync(SECURE_STORE_KEYS.ACCESS_TOKEN);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string>),
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let res: Response;
  try {
    res = await fetchWithTimeout(`${API_BASE_URL}${path}`, { ...init, headers, ...webCredentials() });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('NETWORK_ERROR', 'Unable to reach the API at localhost:4000. Is `pnpm run dev` still running (backend + web)?', 0);
  }

  // FIX (NR-10): Route the 401 retry through the shared mutex instead of
  // calling refreshAccessToken() directly.
  if (res.status === 401 && !shouldSkipRefresh(path)) {
    let refreshedToken: string | null = null;
    if (!isRefreshing) {
      isRefreshing = true;
      try {
        refreshedToken = await refreshAccessToken();
        isRefreshing = false;
        processQueue(refreshedToken);
      } catch (refreshErr) {
        isRefreshing = false;
        processQueue(null);
        if (refreshErr instanceof ApiError && refreshErr.status !== 401) throw refreshErr;
        await useAuthStore.getState().logout();
        throw new ApiError('SESSION_EXPIRED', 'Session expired. Please login again.', 401);
      }
    } else {
      // Queue this request behind the in-flight refresh.
      refreshedToken = await new Promise<string | null>((resolve, reject) => {
        failedQueue.push((token) => {
          if (!token) return reject(new ApiError('SESSION_EXPIRED', 'Session expired', 401));
          resolve(token);
        });
      });
    }
    if (refreshedToken) {
      headers.Authorization = `Bearer ${refreshedToken}`;
      try {
        res = await fetchWithTimeout(`${API_BASE_URL}${path}`, { ...init, headers, ...webCredentials() });
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError('NETWORK_ERROR', 'Unable to reach the API at localhost:4000. Is `pnpm run dev` still running (backend + web)?', 0);
      }
    } else {
      await useAuthStore.getState().logout();
      throw new ApiError('SESSION_EXPIRED', 'Session expired. Please login again.', 401);
    }
  }

  const body: ApiResponse<T[]> = await res.json().catch(() => ({
    success: false,
    data: [] as T[],
  }));

  if (!res.ok || !body.success) {
    throwApiError(res.status, body.error);
  }

  if (!body.meta) {
    throw new ApiError('INVALID_RESPONSE', 'Missing pagination metadata', res.status);
  }

  return { data: body.data, meta: body.meta };
}

async function fetchWithAuthRetry(path: string, init: RequestInit = {}): Promise<Response> {
  const accessToken = await SecureStore.getItemAsync(SECURE_STORE_KEYS.ACCESS_TOKEN);
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string>),
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let res: Response;
  try {
    res = await fetchWithTimeout(`${API_BASE_URL}${path}`, { ...init, headers, ...webCredentials() });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      'NETWORK_ERROR',
      'Unable to reach the API at localhost:4000. Is `pnpm run dev` still running (backend + web)?',
      0,
    );
  }

  if (res.status === 401 && !shouldSkipRefresh(path)) {
    if (!isRefreshing) {
      isRefreshing = true;
      try {
        const newToken = await refreshAccessToken();
        isRefreshing = false;
        processQueue(newToken);
        if (newToken) {
          headers.Authorization = `Bearer ${newToken}`;
          return fetch(`${API_BASE_URL}${path}`, { ...init, headers, ...webCredentials() });
        }
        await useAuthStore.getState().logout();
        throw new ApiError('SESSION_EXPIRED', 'Session expired. Please login again.', 401);
      } catch (refreshErr) {
        // FIX (MOB-C1): Flush the queue BEFORE logging out.
        isRefreshing = false;
        processQueue(null);
        if (refreshErr instanceof ApiError && refreshErr.status !== 401) {
          throw refreshErr;
        }
        await useAuthStore.getState().logout();
        throw new ApiError('SESSION_EXPIRED', 'Session expired. Please login again.', 401);
      }
    } else {
      return new Promise<Response>((resolve, reject) => {
        failedQueue.push((token) => {
          if (!token) {
            reject(new ApiError('SESSION_EXPIRED', 'Session expired', 401));
            return;
          }
          fetchWithAuthRetry(path, {
            ...init,
            headers: { ...headers, Authorization: `Bearer ${token}` },
          })
            .then(resolve)
            .catch(reject);
        });
      });
    }
  }

  return res;
}

async function parseDownloadError(res: Response): Promise<never> {
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const body = await res.json().catch(() => null);
    throwApiError(res.status, {
      code: body?.error?.code ?? 'DOWNLOAD_FAILED',
      message: body?.error?.message ?? body?.message ?? `Download failed (${res.status})`,
    });
  }
  throwApiError(res.status, {
    code: 'DOWNLOAD_FAILED',
    message: `Download failed (${res.status})`,
  });
}

async function shareBlobOnWeb(blob: Blob, filename: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof File === 'undefined') return false;
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { files?: File[]; title?: string }) => Promise<void>;
  };
  if (typeof nav.share !== 'function' || !nav.canShare?.({ files: [file] })) return false;
  try {
    await nav.share({ files: [file], title: filename });
    return true;
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const msg = err instanceof Error ? err.message : '';
    // User dismissed the share sheet — treat as handled, not a download failure.
    if (name === 'AbortError' || /cancel|dismiss/i.test(msg)) return true;
    return false;
  }
}

async function triggerBrowserDownload(blob: Blob, filename: string): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  // iOS Safari / iPadOS ignore <a download> for blob: URLs. Prefer the native
  // share sheet (Save to Files / Files app) when the browser supports it.
  if (isIOSWeb()) {
    if (await shareBlobOnWeb(blob, filename)) return;
    const url = window.URL.createObjectURL(blob);
    const opened = window.open(url, '_blank', 'noopener');
    if (!opened) {
      window.location.assign(url);
    }
    window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
    return;
  }
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Delay revoke: revoking immediately after click cancels the download in some browsers.
  window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
}

/**
 * Save a blob as a download (web) or to the app documents directory (native).
 * Returns the local file URI on native, or null on web after triggering the browser download.
 */
export async function saveDownloadBlob(blob: Blob, filename: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    await triggerBrowserDownload(blob, filename);
    return null;
  }
  const base64 = await blobToBase64(blob);
  const fileUri = `${FileSystem.documentDirectory}${filename}`;
  await FileSystem.writeAsStringAsync(fileUri, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return fileUri;
}

/** Download a JSON object as a `.json` file. */
export async function downloadJsonObject(data: unknown, filename: string): Promise<string | null> {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  return saveDownloadBlob(blob, filename);
}

/**
 * Download a binary file from the API and save it locally or trigger a browser download.
 * Returns the local file URI on native, or null on web.
 */
export async function apiDownload(
  path: string,
  filename: string,
  _mimeType: DownloadMimeType,
): Promise<string | null> {
  const res = await fetchWithAuthRetry(path);
  if (!res.ok) {
    await parseDownloadError(res);
  }
  const blob = await res.blob();
  return saveDownloadBlob(blob, filename);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      // strip "data:application/...;base64,"
      resolve(result.split(',')[1] ?? '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export async function refreshAccessToken(): Promise<string | null> {
  const storedRefresh = await SecureStore.getItemAsync(SECURE_STORE_KEYS.REFRESH_TOKEN);
  const refreshToken =
    storedRefresh && storedRefresh !== 'undefined' ? storedRefresh : null;

  const res = await fetchWithTimeout(`${API_BASE_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(refreshToken ? { refreshToken } : {}),
    ...webCredentials(),
  });
  if (!res.ok) return null;
  const body = await res.json();
  if (!body.success || !body.data?.accessToken) return null;

  await SecureStore.setItemAsync(SECURE_STORE_KEYS.ACCESS_TOKEN, body.data.accessToken);
  if (body.data.refreshToken) {
    await SecureStore.setItemAsync(SECURE_STORE_KEYS.REFRESH_TOKEN, body.data.refreshToken);
  }
  useAuthStore.setState({ accessToken: body.data.accessToken, isAuthenticated: true });
  scheduleAccessTokenRefresh(body.data.accessToken);
  return body.data.accessToken as string;
}
