import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, qs, tokenStore } from "@/lib/api";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("api() client", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    tokenStore.set("old-token");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the bearer token and JSON body", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true }));
    await api("/leads", { method: "POST", json: { a: 1 } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v1/leads");
    expect((init.headers as Headers).get("authorization")).toBe("Bearer old-token");
    expect(init.body).toBe('{"a":1}');
  });

  it("on 401 refreshes once (shared by parallel requests) and retries", async () => {
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url === "/api/v1/auth/refresh") return json(200, { accessToken: "new-token" });
      const auth = (init.headers as Headers).get("authorization");
      return auth === "Bearer new-token" ? json(200, { url }) : json(401, { error: { code: "UNAUTHORIZED", message: "expired" } });
    });
    const [a, b] = await Promise.all([api<{ url: string }>("/leads"), api<{ url: string }>("/contacts")]);
    expect(a.url).toBe("/api/v1/leads");
    expect(b.url).toBe("/api/v1/contacts");
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/v1/auth/refresh")).toHaveLength(1);
    expect(tokenStore.get()).toBe("new-token");
  });

  it("calls the session-expired handler when refresh fails", async () => {
    const expired = vi.fn();
    tokenStore.onExpired(expired);
    fetchMock.mockImplementation(async (url: string) => (url === "/api/v1/auth/refresh" ? json(401, {}) : json(401, { error: { code: "UNAUTHORIZED", message: "no" } })));
    await expect(api("/leads")).rejects.toBeInstanceOf(ApiError);
    expect(expired).toHaveBeenCalled();
  });

  it("exposes the API error shape including field errors", async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: { code: "VALIDATION_ERROR", message: "Invalid request body", requestId: "r1", details: [{ field: "email", message: "must be a valid email" }] } }));
    const err = (await api("/leads", { method: "POST", json: {} }).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(err.fieldErrors).toEqual({ email: "must be a valid email" });
    expect(err.body.requestId).toBe("r1");
  });

  it("qs drops empty values", () => {
    expect(qs({ a: "x", b: "", c: undefined, d: 0, e: null })).toBe("?a=x&d=0");
    expect(qs({})).toBe("");
  });
});
