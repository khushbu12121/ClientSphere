/**
 * CSV lead import (Assessments 05 + 02, Incident 1).
 *
 *  POST /imports            upload + analyze (Python service) -> stored preview. Same file twice => same job.
 *  GET  /imports            history
 *  GET  /imports/:id        job summary
 *  GET  /imports/:id/rows   preview rows (filter by status)
 *  POST /imports/:id/commit write VALID rows as leads in ONE transaction (idempotent: re-commit returns the result)
 *  GET  /imports/:id/errors.csv  downloadable invalid/duplicate/skipped row report
 */
import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { sql } from "kysely";
import { z } from "zod";
import { assertPermission, type AuthUser } from "../access/context.js";
import type { Database, DbOrTx } from "../db/index.js";
import { PgCode, pgErrorCode } from "../db/index.js";
import type { IntelligenceClient } from "../integrations/intelligence.js";
import { audit } from "../lib/audit.js";
import { AppError, notFound } from "../lib/errors.js";
import { pageMeta, paginationQuery, parse, uuidParam } from "../lib/http.js";
import { currentUser } from "../middleware/core.js";

const LEAD_FIELDS = ["first_name", "last_name", "email", "phone", "company_name", "job_title", "source", "website", "employee_count", "country"] as const;
const BATCH = 500;

const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255).regex(/\.csv$/i, "must be a .csv file"),
  csvText: z.string().min(1, "file is empty").max(5 * 1024 * 1024, "file is larger than 5 MB"),
  columnMapping: z
    .record(z.string().max(200), z.enum(LEAD_FIELDS))
    .refine((m) => Object.values(m).includes("first_name") && Object.values(m).includes("last_name"), "first_name and last_name must be mapped")
    .refine((m) => new Set(Object.values(m)).size === Object.values(m).length, "each field can be mapped only once"),
  defaultCountry: z.string().regex(/^[A-Z]{2}$/).default("IN"),
});

// ---- shape returned by the intelligence service (subset we use) ----
interface AnalyzedRow {
  row_number: number;
  status: "VALID" | "INVALID" | "DUPLICATE";
  raw: Record<string, string>;
  normalized: Record<string, string | number | null> | null;
  errors: string[];
  warnings: string[];
  duplicates: { match_type: string; against: string; other_row_number: number | null; existing_id: string | null; existing_entity_type: string | null; similarity: number; blocking: boolean }[];
  score: { score: number; factors: unknown[]; config_version: string } | null;
}
interface AnalyzeReport {
  summary: { total_rows: number; valid_rows: number; invalid_rows: number; duplicate_rows: number; error_counts: Record<string, number> };
  rows: AnalyzedRow[];
  unmapped_headers: string[];
  processing_ms: number;
}

/** Admins see every import in the org; others see their own. */
async function loadVisibleJob(db: DbOrTx, u: AuthUser, id: string, forUpdate = false) {
  let q = db.selectFrom("importJobs").selectAll().where("id", "=", id).where("organizationId", "=", u.organizationId);
  if (u.role !== "ADMIN") q = q.where("createdById", "=", u.id);
  if (forUpdate) q = q.forUpdate();
  const job = await q.executeTakeFirst();
  if (!job) throw notFound("Import");
  return job;
}

/** Prevent CSV/formula injection when the report is opened in Excel. */
function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function importsRouter(db: Database, intelligence: IntelligenceClient): Router {
  const r = Router();

  r.post("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:import");
    const body = parse(uploadSchema, req.body);
    const fileSha256 = createHash("sha256").update(body.csvText, "utf8").digest("hex");

    // Incident 1 prevention: identical content already uploaded in this org => return that job.
    const existing = await db.selectFrom("importJobs").selectAll().where("organizationId", "=", u.organizationId).where("fileSha256", "=", fileSha256).executeTakeFirst();
    if (existing) {
      res.status(200).json({ data: existing, reused: true, message: "This exact file was already uploaded; returning the existing import." });
      return;
    }

    // Send existing dedup keys so the service can flag rows that duplicate CRM records.
    const [leads, contacts] = await Promise.all([
      db.selectFrom("leads").select(["id", "firstName", "lastName", "emailNormalized", "phoneNormalized", "companyName"])
        .where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).execute(),
      db.selectFrom("contacts").select(["id", "firstName", "lastName", "emailNormalized", "phoneNormalized"])
        .where("organizationId", "=", u.organizationId).where("deletedAt", "is", null).execute(),
    ]);
    const existingRecords = [
      ...leads.map((l) => ({ id: l.id, entity_type: "LEAD", first_name: l.firstName, last_name: l.lastName, email_normalized: l.emailNormalized, phone_normalized: l.phoneNormalized, company_name: l.companyName })),
      ...contacts.map((c) => ({ id: c.id, entity_type: "CONTACT", first_name: c.firstName, last_name: c.lastName, email_normalized: c.emailNormalized, phone_normalized: c.phoneNormalized })),
    ];

    const { data: report, attempts, durationMs } = await intelligence.post<AnalyzeReport>(
      "/v1/leads/import/analyze",
      { csv_text: body.csvText, column_mapping: body.columnMapping, default_country: body.defaultCountry, existing_records: existingRecords },
      req.requestId,
    );

    try {
      const job = await db.transaction().execute(async (tx) => {
        const j = await tx.insertInto("importJobs").values({
          organizationId: u.organizationId, createdById: u.id, fileName: body.fileName, fileSha256,
          columnMapping: JSON.stringify(body.columnMapping), status: "VALIDATED",
          totalRows: report.summary.total_rows, validRows: report.summary.valid_rows,
          invalidRows: report.summary.invalid_rows, duplicateRows: report.summary.duplicate_rows,
        }).returningAll().executeTakeFirstOrThrow();

        for (let i = 0; i < report.rows.length; i += BATCH) {
          await tx.insertInto("importRows").values(report.rows.slice(i, i + BATCH).map((row) => ({
            importJobId: j.id,
            rowNumber: row.row_number,
            // jsonb does not keep key order, so keep the CSV's column order as a list of pairs.
            raw: JSON.stringify(Object.entries(row.raw).map(([column, value]) => ({ column, value }))),
            normalized: row.normalized ? JSON.stringify({ ...row.normalized, warnings: row.warnings, duplicates: row.duplicates, score: row.score }) : null,
            status: row.status,
            errors: row.status === "DUPLICATE" && row.errors.length === 0
              ? row.duplicates.filter((d) => d.blocking).map((d) => (d.against === "file" ? `duplicate of row ${d.other_row_number} (${d.match_type})` : `already in CRM as ${d.existing_entity_type?.toLowerCase()} (${d.match_type})`))
              : row.errors,
            duplicateOfLeadId: row.duplicates.find((d) => d.blocking && d.existing_entity_type === "LEAD")?.existing_id ?? null,
          }))).execute();
        }
        await audit(tx, req, { action: "CREATE", entityType: "IMPORT", entityId: j.id, changes: { fileName: body.fileName, summary: report.summary, serviceAttempts: attempts, serviceMs: durationMs } });
        return j;
      });
      res.status(201).location(`/api/v1/imports/${job.id}`).json({
        data: job,
        reused: false,
        preview: { unmappedHeaders: report.unmapped_headers, errorCounts: report.summary.error_counts },
      });
    } catch (err) {
      // Two identical uploads at the same moment: the unique index lets only one job in.
      if (pgErrorCode(err) === PgCode.uniqueViolation) {
        const winner = await db.selectFrom("importJobs").selectAll().where("organizationId", "=", u.organizationId).where("fileSha256", "=", fileSha256).executeTakeFirstOrThrow();
        res.status(200).json({ data: winner, reused: true, message: "This exact file was already uploaded; returning the existing import." });
        return;
      }
      throw err;
    }
  });

  r.get("/", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:import");
    const q = parse(paginationQuery, req.query, "query");
    let b = db.selectFrom("importJobs").where("importJobs.organizationId", "=", u.organizationId);
    if (u.role !== "ADMIN") b = b.where("importJobs.createdById", "=", u.id);
    const [rows, total] = await Promise.all([
      b.innerJoin("users", "users.id", "importJobs.createdById").selectAll("importJobs").select("users.fullName as createdByName")
        .orderBy("importJobs.createdAt", "desc").orderBy("importJobs.id").limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows, meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  r.get("/:id", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:import");
    res.json({ data: await loadVisibleJob(db, u, parse(uuidParam, req.params.id, "id")) });
  });

  r.get("/:id/rows", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:import");
    const job = await loadVisibleJob(db, u, parse(uuidParam, req.params.id, "id"));
    const q = parse(paginationQuery.extend({ status: z.enum(["VALID", "INVALID", "DUPLICATE", "IMPORTED", "SKIPPED"]).optional() }), req.query, "query");
    let b = db.selectFrom("importRows").where("importJobId", "=", job.id);
    if (q.status) b = b.where("status", "=", q.status);
    const [rows, total] = await Promise.all([
      b.selectAll().orderBy("rowNumber").limit(q.pageSize).offset((q.page - 1) * q.pageSize).execute(),
      b.select((eb) => eb.fn.countAll<string>().as("n")).executeTakeFirstOrThrow(),
    ]);
    res.json({ data: rows, meta: pageMeta(q.page, q.pageSize, Number(total.n)) });
  });

  r.get("/:id/errors.csv", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:import");
    const job = await loadVisibleJob(db, u, parse(uuidParam, req.params.id, "id"));
    const rows = await db.selectFrom("importRows").select(["rowNumber", "status", "errors", "raw"]).where("importJobId", "=", job.id)
      .where("status", "in", ["INVALID", "DUPLICATE", "SKIPPED"]).orderBy("rowNumber").execute();
    type Cell = { column: string; value: string };
    const headers = rows.length ? (rows[0]!.raw as Cell[]).map((c) => c.column) : [];
    const lines = [["row", "status", "problems", ...headers].map(csvCell).join(",")];
    for (const row of rows) {
      const raw = row.raw as Cell[];
      lines.push([row.rowNumber, row.status, row.errors.join("; "), ...raw.map((c) => c.value)].map(csvCell).join(","));
    }
    const safeName = job.fileName.replace(/[^A-Za-z0-9._-]/g, "_").replace(/\.csv$/i, "");
    res.type("text/csv").attachment(`${safeName}-problems.csv`).send(lines.join("\r\n") + "\r\n");
  });

  r.post("/:id/commit", async (req, res) => {
    const u = currentUser(req);
    assertPermission(u, "lead:import");
    const id = parse(uuidParam, req.params.id, "id");

    const result = await db.transaction().execute(async (tx) => {
      const job = await loadVisibleJob(tx, u, id, true); // row lock: a second commit waits, then sees COMPLETED
      if (job.status === "COMPLETED") return { job, alreadyCommitted: true, imported: job.importedRows, skipped: 0 };
      if (job.status !== "VALIDATED") throw new AppError(409, "INVALID_TRANSITION", `Import is ${job.status.toLowerCase()} and cannot be committed`);

      const owner = u.role === "SALES_REP" || u.role === "SALES_MANAGER" ? u.id : null; // others => unassigned, routed by automation
      const team = owner ? await tx.selectFrom("teamMembers").select("teamId").where("userId", "=", owner).orderBy("joinedAt").executeTakeFirst() : undefined;
      const validRows = await tx.selectFrom("importRows").select(["id", "rowNumber", "normalized"]).where("importJobId", "=", job.id).where("status", "=", "VALID").orderBy("rowNumber").execute();

      let imported = 0;
      let skipped = 0;
      for (let i = 0; i < validRows.length; i += BATCH) {
        const batch = validRows.slice(i, i + BATCH).map((row) => {
          const n = row.normalized as Record<string, unknown> & { score?: { score: number; factors: unknown[] } | null };
          return {
            rowId: row.id,
            lead: {
              id: randomUUID(), organizationId: u.organizationId, ownerId: owner, teamId: team?.teamId ?? null, importJobId: job.id,
              firstName: String(n.first_name), lastName: String(n.last_name),
              email: (n.email as string | null) ?? null, emailNormalized: (n.email as string | null) ?? null,
              phone: (n.phone as string | null) ?? null, phoneNormalized: (n.phone as string | null) ?? null,
              companyName: (n.company_name as string | null) ?? null, jobTitle: (n.job_title as string | null) ?? null,
              source: String(n.source ?? "import").slice(0, 60),
              score: n.score?.score ?? 0, scoreFactors: n.score ? JSON.stringify(n.score.factors) : null,
            },
          };
        });
        // The partial unique index is the final guard: rows that became duplicates since the
        // preview (someone created the same lead meanwhile) are skipped, not double-inserted.
        const inserted = await tx.insertInto("leads").values(batch.map((b) => b.lead))
          .onConflict((oc) => oc.columns(["organizationId", "emailNormalized"]).where("deletedAt", "is", null).where("emailNormalized", "is not", null).doNothing())
          .returning("id").execute();
        const insertedIds = new Set(inserted.map((x) => x.id));
        const ok = batch.filter((b) => insertedIds.has(b.lead.id));
        const dup = batch.filter((b) => !insertedIds.has(b.lead.id));

        for (const b of ok) {
          await tx.updateTable("importRows").set({ status: "IMPORTED", createdLeadId: b.lead.id }).where("id", "=", b.rowId).execute();
        }
        for (const b of dup) {
          const other = await tx.selectFrom("leads").select("id").where("organizationId", "=", u.organizationId)
            .where("emailNormalized", "=", b.lead.emailNormalized).where("deletedAt", "is", null).executeTakeFirst();
          await tx.updateTable("importRows").set({ status: "SKIPPED", duplicateOfLeadId: other?.id ?? null, errors: sql`ARRAY['email already exists in CRM (added after preview)']::text[]` }).where("id", "=", b.rowId).execute();
        }
        if (ok.length) {
          await tx.insertInto("domainEvents").values(ok.map((b) => ({
            organizationId: u.organizationId, trigger: "LEAD_CREATED" as const, entityType: "LEAD" as const, entityId: b.lead.id,
            payload: JSON.stringify({ importJobId: job.id }),
          }))).execute();
        }
        imported += ok.length;
        skipped += dup.length;
      }

      const done = await tx.updateTable("importJobs").set({ status: "COMPLETED", importedRows: imported, completedAt: new Date() })
        .where("id", "=", job.id).returningAll().executeTakeFirstOrThrow();
      await audit(tx, req, { action: "UPDATE", entityType: "IMPORT", entityId: job.id, changes: { committed: true, imported, skipped } });
      return { job: done, alreadyCommitted: false, imported, skipped };
    });

    res.json({ data: result.job, imported: result.imported, skippedAsDuplicate: result.skipped, alreadyCommitted: result.alreadyCommitted });
  });

  return r;
}
