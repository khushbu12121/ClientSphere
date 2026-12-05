/** Regression: SQL DATE values must not shift a day outside UTC (found in session 4). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestApp } from "./helpers.js";

const ctx = setupTestApp();
beforeAll(() => ctx.reseed());
afterAll(() => ctx.close());

describe("calendar dates are timezone-proof", () => {
  it("tests really run in a non-UTC timezone", () => {
    expect(new Date("2026-12-15T00:00:00Z").getTimezoneOffset()).toBe(-330);
  });

  it("an expected close date comes back exactly as sent", async () => {
    const rep1 = await ctx.as("rep1");
    const created = await rep1.post("/api/v1/opportunities", { name: "Date check", amount: 100, expectedCloseDate: "2026-12-15" });
    expect(created.status).toBe(201);
    expect(created.body.data.expectedCloseDate).toBe("2026-12-15");
    expect((await rep1.get(`/api/v1/opportunities/${created.body.data.id}`)).body.data.expectedCloseDate).toBe("2026-12-15");
    const filtered = await rep1.get("/api/v1/opportunities?closingFrom=2026-12-15&closingTo=2026-12-15");
    expect(filtered.body.data.map((o: { id: string }) => o.id)).toContain(created.body.data.id);
  });

  it.each(["2026-02-30", "15/12/2026", "2026-12-15T10:00:00Z", "tomorrow"])("rejects %s", async (d) => {
    const res = await (await ctx.as("rep1")).post("/api/v1/opportunities", { name: "x", amount: 1, expectedCloseDate: d });
    expect(res.status).toBe(400);
  });
});
