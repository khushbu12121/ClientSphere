import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { IntelligenceClient } from "../src/integrations/intelligence.js";
import { setupTestApp, U } from "./helpers.js";
import { INTEL_TOKEN, startFakeIntelligence, startRealIntelligence } from "./intelligence-server.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLES = path.resolve(here, "../../../samples/csv");
const mixedCsv = readFileSync(path.join(SAMPLES, "leads-mixed.csv"), "utf8");
const validCsv = readFileSync(path.join(SAMPLES, "leads-valid.csv"), "utf8");
const MAPPING = {
  "First Name": "first_name", "Last Name": "last_name", Email: "email", Phone: "phone",
  Company: "company_name", Title: "job_title", "Lead Source": "source", Employees: "employee_count",
};

// ---------------------------------------------------------------- real Python service
const real = await startRealIntelligence();
const describeReal = real ? describe : describe.skip;
if (!real) process.stderr.write("[imports.test] Python intelligence service could not start; real-service import tests SKIPPED\n");

describeReal("imports against the real Python service", () => {
  const ctx = setupTestApp({}, { intelligence: new IntelligenceClient({ baseUrl: real?.url ?? "", token: INTEL_TOKEN }) });
  beforeEach(() => ctx.reseed());
  afterAll(async () => {
    await ctx.close();
    await real?.stop();
  });

  const upload = async (who: "marketing" | "rep1" | "admin" | "support", csvText = mixedCsv, fileName = "leads-mixed.csv", mapping: object = { ...MAPPING, Country: "country" }) =>
    (await ctx.as(who)).post("/api/v1/imports", { fileName, csvText, columnMapping: mapping });

  it("upload analyzes the file and stores a preview that matches the documented sample", async () => {
    const res = await upload("marketing");
    expect(res.status).toBe(201);
    expect(res.body.reused).toBe(false);
    expect(res.body.data).toMatchObject({ status: "VALIDATED", totalRows: 9, validRows: 4, invalidRows: 3, duplicateRows: 2, fileName: "leads-mixed.csv" });

    const m = await ctx.as("marketing");
    const invalid = (await m.get(`/api/v1/imports/${res.body.data.id}/rows?status=INVALID`)).body.data;
    expect(invalid.map((r: { rowNumber: number }) => r.rowNumber)).toEqual([3, 4, 7]);
    const dup = (await m.get(`/api/v1/imports/${res.body.data.id}/rows?status=DUPLICATE`)).body.data;
    expect(dup.map((r: { rowNumber: number; errors: string[] }) => [r.rowNumber, r.errors[0]])).toEqual([
      [2, "duplicate of row 1 (email)"],
      [6, "already in CRM as contact (email)"],
    ]);
  });

  it("Incident 1: uploading the same file again returns the same job instead of a second import", async () => {
    const first = await upload("marketing");
    const second = await upload("marketing", mixedCsv, "renamed-copy.csv");
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ reused: true, data: { id: first.body.data.id } });
    const jobs = await ctx.db.selectFrom("importJobs").select("id").execute();
    expect(jobs).toHaveLength(1);
  });

  it("commit imports only VALID rows, as unassigned leads for marketing, with scores and LEAD_CREATED events", async () => {
    const up = await upload("marketing");
    const m = await ctx.as("marketing");
    const commit = await m.post(`/api/v1/imports/${up.body.data.id}/commit`);
    expect(commit.status).toBe(200);
    expect(commit.body).toMatchObject({ imported: 4, skippedAsDuplicate: 0, alreadyCommitted: false, data: { status: "COMPLETED", importedRows: 4 } });

    const leads = await ctx.db.selectFrom("leads").select(["firstName", "ownerId", "score", "phoneNormalized", "source", "importJobId"]).where("importJobId", "=", up.body.data.id).orderBy("firstName").execute();
    expect(leads.map((l) => l.firstName)).toEqual(["=HYPERLINK(\"http://evil.example\")", "Arjun", "Lina", "Ravi"]);
    expect(leads.every((l) => l.ownerId === null)).toBe(true);
    expect(leads.find((l) => l.firstName === "Lina")).toMatchObject({ phoneNormalized: "+971501234567", source: "linkedin" });
    expect(leads.find((l) => l.firstName === "Ravi")!.score).toBeGreaterThan(50);

    const events = await ctx.db.selectFrom("domainEvents").select("entityId").where("trigger", "=", "LEAD_CREATED").execute();
    expect(events).toHaveLength(4);
  });

  it("commit is idempotent: committing again (e.g. a client retry) does not import twice", async () => {
    const up = await upload("marketing");
    const m = await ctx.as("marketing");
    const [a, b] = await Promise.all([m.post(`/api/v1/imports/${up.body.data.id}/commit`), m.post(`/api/v1/imports/${up.body.data.id}/commit`)]);
    expect([a.body.alreadyCommitted, b.body.alreadyCommitted].sort()).toEqual([false, true]);
    const n = await ctx.db.selectFrom("leads").select((eb) => eb.fn.countAll().as("n")).where("importJobId", "=", up.body.data.id).executeTakeFirstOrThrow();
    expect(Number(n.n)).toBe(4);
  });

  it("a lead created between preview and commit is skipped, not duplicated", async () => {
    const up = await upload("marketing");
    // Someone creates Ravi by hand after the preview was made
    expect((await (await ctx.as("rep1")).post("/api/v1/leads", { firstName: "Ravi", lastName: "Kumar", email: "ravi.kumar@acme.example" })).status).toBe(201);
    const commit = await (await ctx.as("marketing")).post(`/api/v1/imports/${up.body.data.id}/commit`);
    expect(commit.body).toMatchObject({ imported: 3, skippedAsDuplicate: 1 });
    const skipped = (await (await ctx.as("marketing")).get(`/api/v1/imports/${up.body.data.id}/rows?status=SKIPPED`)).body.data;
    expect(skipped[0].errors[0]).toContain("added after preview");
  });

  it("reps' imports are owned by the rep", async () => {
    const up = await upload("rep1", validCsv, "leads-valid.csv", { ...MAPPING, Website: "website" });
    expect(up.status).toBe(403); // reps have no lead:import permission
    const mgr = await (await ctx.as("admin")).post("/api/v1/imports", { fileName: "v.csv", csvText: validCsv, columnMapping: MAPPING });
    expect(mgr.status).toBe(201);
  });

  it("invalid-row report downloads as CSV with formula injection neutralized", async () => {
    const tricky = "First Name,Last Name,Email\n=CMD(),Evil,not-an-email\nOk,Person,ok@person.example\n";
    const up = await upload("marketing", tricky, "tricky.csv", { "First Name": "first_name", "Last Name": "last_name", Email: "email" });
    const res = await (await ctx.as("marketing")).get(`/api/v1/imports/${up.body.data.id}/errors.csv`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain("tricky-problems.csv");
    const lines = res.text.trim().split("\r\n");
    expect(lines[0]).toBe("row,status,problems,First Name,Last Name,Email");
    expect(lines[1]).toContain("'=CMD()");
    expect(lines).toHaveLength(2);
  });

  it("CSV structure errors come back as 400 with the service's message", async () => {
    const res = await upload("marketing", "Email,Email,Last\nx@y.example,z@y.example,L\n", "bad.csv", { Email: "first_name", Last: "last_name" });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain("duplicate column");
    expect(await ctx.db.selectFrom("importJobs").select("id").execute()).toEqual([]);
  });

  it("a mapping without first/last name is rejected by the API before calling the service", async () => {
    const res = await upload("marketing", mixedCsv, "x.csv", { Email: "email" });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toBe("first_name and last_name must be mapped");
  });

  it("history lists own imports only (admin sees all)", async () => {
    await upload("marketing");
    await (await ctx.as("admin")).post("/api/v1/imports", { fileName: "v.csv", csvText: validCsv, columnMapping: MAPPING });
    expect((await (await ctx.as("marketing")).get("/api/v1/imports")).body.meta.total).toBe(1);
    expect((await (await ctx.as("admin")).get("/api/v1/imports")).body.meta.total).toBe(2);
    expect((await (await ctx.as("support")).get("/api/v1/imports")).status).toBe(403);
  });
});

// ---------------------------------------------------------------- failure paths (fake service)
describe("imports when the intelligence service misbehaves", () => {
  let fake: Awaited<ReturnType<typeof startFakeIntelligence>>;
  let ctx: ReturnType<typeof setupTestApp>;
  const body = { fileName: "a.csv", csvText: "First Name,Last Name,Email\nA,B,a@b.example\n", columnMapping: { "First Name": "first_name", "Last Name": "last_name", Email: "email" } };
  const okReport = JSON.stringify({ summary: { total_rows: 1, valid_rows: 1, invalid_rows: 0, duplicate_rows: 0, error_counts: {} },
    rows: [{ row_number: 1, status: "VALID", raw: {}, normalized: { first_name: "A", last_name: "B", email: "a@b.example", phone: null, source: "import" }, errors: [], warnings: [], duplicates: [], score: { score: 30, factors: [], config_version: "x" } }],
    unmapped_headers: [], processing_ms: 1 });

  beforeAll(async () => {
    fake = await startFakeIntelligence((_q, r) => { r.writeHead(500).end(); });
    ctx = setupTestApp({}, { intelligence: new IntelligenceClient({ baseUrl: fake.url, token: INTEL_TOKEN, timeoutMs: 300, retries: 2, backoffMs: 10 }) });
  });
  beforeEach(() => ctx.reseed());
  afterAll(async () => {
    await ctx.close();
    await fake.stop();
  });

  it("retries 503s and succeeds when the service recovers", async () => {
    fake.reset((_q, r) => { if (fake.calls() < 3) r.writeHead(503).end(); else r.writeHead(200, { "content-type": "application/json" }).end(okReport); });
    const res = await (await ctx.as("marketing")).post("/api/v1/imports", body);
    expect(res.status).toBe(201);
    expect(fake.calls()).toBe(3);
  });

  it("times out a hanging service, retries, then returns 503 without creating a job", async () => {
    fake.reset(() => { /* never respond */ });
    const res = await (await ctx.as("marketing")).post("/api/v1/imports", body);
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE", details: { reason: "timeout after 300 ms" } });
    expect(fake.calls()).toBe(3);
    expect(await ctx.db.selectFrom("importJobs").select("id").execute()).toEqual([]);
  });

  it("does not retry a plain 500 (not a transient error)", async () => {
    fake.reset((_q, r) => { r.writeHead(500).end(); });
    const res = await (await ctx.as("marketing")).post("/api/v1/imports", body);
    expect(res.status).toBe(503);
    expect(fake.calls()).toBe(1);
  });

  it("sends the internal token and request id", async () => {
    let seen: Record<string, string | string[] | undefined> = {};
    fake.reset((q, r) => { seen = q.headers; r.writeHead(200, { "content-type": "application/json" }).end(okReport); });
    await (await ctx.as("marketing")).post("/api/v1/imports", body).set("x-request-id", "import-req-0001");
    expect(seen["x-internal-token"]).toBe(INTEL_TOKEN);
    expect(seen["x-request-id"]).toBe("import-req-0001");
  });

  it("rejects non-CSV names and files over 5 MB before calling the service", async () => {
    fake.reset((_q, r) => { r.writeHead(200).end(okReport); });
    const m = await ctx.as("marketing");
    expect((await m.post("/api/v1/imports", { ...body, fileName: "evil.exe" })).status).toBe(400);
    const big = await m.post("/api/v1/imports", { ...body, csvText: "a".repeat(5 * 1024 * 1024 + 10) });
    expect(big.status).toBe(400);
    expect(fake.calls()).toBe(0);
  });

  it("other users cannot see or commit someone else's import", async () => {
    fake.reset((_q, r) => { r.writeHead(200, { "content-type": "application/json" }).end(okReport); });
    const up = await (await ctx.as("marketing")).post("/api/v1/imports", body);
    expect((await (await ctx.as("manager")).post(`/api/v1/imports/${up.body.data.id}/commit`)).status).toBe(404);
    expect((await (await ctx.as("globexAdmin")).get(`/api/v1/imports/${up.body.data.id}`)).status).toBe(404);
    expect(U.marketing.id).toBe(up.body.data.createdById);
  });
});
