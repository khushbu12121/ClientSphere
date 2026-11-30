/**
 * HTTP client for the Python intelligence service.
 *  - every call has a timeout (AbortSignal)
 *  - network errors, timeouts and 502/503/504 are retried with exponential backoff
 *    (safe: the service is stateless, so repeating a call has no side effects)
 *  - 4xx are NOT retried; 422 becomes a 400 for our caller with the service's message
 *  - anything else becomes 503 DEPENDENCY_UNAVAILABLE (never a raw upstream error)
 */
import { AppError } from "../lib/errors.js";

export interface IntelligenceOptions {
  baseUrl: string;
  token: string | undefined;
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  fetchImpl?: typeof fetch;
}

const RETRYABLE = new Set([502, 503, 504]);

export class IntelligenceClient {
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly backoffMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: IntelligenceOptions) {
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.retries = opts.retries ?? 2;
    this.backoffMs = opts.backoffMs ?? 250;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async post<T>(path: string, body: unknown, requestId: string, callOpts: { timeoutMs?: number; retries?: number } = {}): Promise<{ data: T; attempts: number; durationMs: number }> {
    if (!this.opts.token) throw new AppError(503, "DEPENDENCY_UNAVAILABLE", "Intelligence service is not configured");
    const timeoutMs = callOpts.timeoutMs ?? this.timeoutMs;
    const retries = callOpts.retries ?? this.retries;
    const started = Date.now();
    let lastProblem = "unknown error";
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      try {
        const res = await this.fetchImpl(`${this.opts.baseUrl.replace(/\/$/, "")}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-internal-token": this.opts.token, "x-request-id": requestId },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return { data: (await res.json()) as T, attempts: attempt, durationMs: Date.now() - started };
        if (res.status === 422) {
          const payload = (await res.json().catch(() => ({}))) as { error?: { message?: string; details?: { field?: string; message?: string }[] } };
          const reasons = Array.isArray(payload.error?.details) ? payload.error.details.map((d) => d.message).filter(Boolean) : [];
          const message = reasons.length ? `File could not be processed: ${reasons.join("; ")}` : (payload.error?.message ?? "File could not be processed");
          throw new AppError(400, "VALIDATION_ERROR", message, payload.error?.details);
        }
        lastProblem = `HTTP ${res.status}`;
        if (!RETRYABLE.has(res.status)) break;
      } catch (err) {
        if (err instanceof AppError) throw err;
        lastProblem = (err as Error).name === "TimeoutError" ? `timeout after ${timeoutMs} ms` : "connection failed";
      }
      if (attempt <= retries) await new Promise((r) => setTimeout(r, this.backoffMs * 2 ** (attempt - 1)));
    }
    throw new AppError(503, "DEPENDENCY_UNAVAILABLE", "Intelligence service is unavailable. Try again shortly.", {
      service: "intelligence",
      reason: lastProblem,
    });
  }
}
