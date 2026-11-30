/**
 * Small fetch wrapper for the ClientSphere API.
 * - The access token lives only in memory (never localStorage) — safer against XSS.
 * - The refresh token is an httpOnly cookie the browser sends to /api/v1/auth/* automatically.
 * - On a 401, one shared refresh is attempted, then the request is retried once.
 */
export interface ApiErrorBody {
  code: string;
  message: string;
  requestId?: string;
  details?: unknown;
}

export class ApiError extends Error {
  constructor(public status: number, public body: ApiErrorBody) {
    super(body.message);
  }
  /** Field-level validation messages, keyed by field name. */
  get fieldErrors(): Record<string, string> {
    const d = this.body.details;
    if (!Array.isArray(d)) return {};
    return Object.fromEntries(d.filter((x) => x && typeof x === "object" && "field" in x).map((x: { field: string; message: string }) => [x.field, x.message]));
  }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onSessionExpired: () => void = () => {};

export const tokenStore = {
  set: (t: string | null) => { accessToken = t; },
  get: () => accessToken,
  onExpired: (fn: () => void) => { onSessionExpired = fn; },
};

export async function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch("/api/v1/auth/refresh", { method: "POST", headers: { "x-requested-with": "ClientSphere" }, credentials: "same-origin" })
      .then(async (r) => {
        if (!r.ok) return false;
        accessToken = ((await r.json()) as { accessToken: string }).accessToken;
        return true;
      })
      .catch(() => false)
      // Callers that already hold this promise share its result; later 401s start a fresh refresh.
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

type Query = Record<string, string | number | boolean | undefined | null>;

export function qs(params: Query): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}, retried = false): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`/api/v1${path}`, { ...init, headers, body, credentials: "same-origin" });

  if (res.status === 401 && !retried && !path.startsWith("/auth/")) {
    if (await refreshSession()) return api<T>(path, init, true);
    onSessionExpired();
  }
  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const payload = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    const err = isJson && payload?.error ? payload.error : { code: "HTTP_" + res.status, message: res.statusText || "Request failed" };
    throw new ApiError(res.status, err);
  }
  return payload as T;
}

export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}
