"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileUp } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Select, Table, TableSkeleton, Th, errorMessage, useToast } from "@/components/ui";
import { api, tokenStore, type Page } from "@/lib/api";
import { cn, fmtDateTime, titleCase } from "@/lib/format";
import { readHeaders } from "@/lib/csv";
import type { ImportJob, ImportRow } from "@/lib/types";

const FIELDS = ["first_name", "last_name", "email", "phone", "company_name", "job_title", "source", "website", "employee_count", "country"] as const;
const GUESS: Record<string, (typeof FIELDS)[number]> = {
  "first name": "first_name", firstname: "first_name", "last name": "last_name", lastname: "last_name", surname: "last_name",
  email: "email", "e-mail": "email", phone: "phone", mobile: "phone", company: "company_name", organisation: "company_name", organization: "company_name",
  title: "job_title", "job title": "job_title", source: "source", "lead source": "source", website: "website", employees: "employee_count", country: "country",
};
const MAX_BYTES = 5 * 1024 * 1024;

type Step = "upload" | "map" | "preview" | "done";

export default function ImportsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [step, setStep] = useState<Step>("upload");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [job, setJob] = useState<ImportJob | null>(null);
  const [rowFilter, setRowFilter] = useState<string>("");
  const headers = useMemo(() => (file ? readHeaders(file.text) : []), [file]);
  const history = useQuery({ queryKey: ["imports"], queryFn: () => api<Page<ImportJob>>("/imports?pageSize=10") });

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.csv$/i.test(f.name)) return toast("error", "Choose a .csv file");
    if (f.size > MAX_BYTES) return toast("error", "The file is larger than 5 MB — split it into smaller files");
    const text = await f.text();
    const hs = readHeaders(text);
    setFile({ name: f.name, text });
    setMapping(Object.fromEntries(hs.map((h) => [h, GUESS[h.toLowerCase()] ?? ""])));
    setStep("map");
  };

  const mapped = Object.values(mapping).filter(Boolean);
  const dupTargets = mapped.filter((t, i) => mapped.indexOf(t) !== i);
  const mappingError = !mapped.includes("first_name") || !mapped.includes("last_name") ? "Map both First name and Last name." : dupTargets.length ? `Each field can be used once (${dupTargets.map(titleCase).join(", ")}).` : mapped.includes("email") || mapped.includes("phone") ? null : "Map Email or Phone so leads can be contacted.";

  const analyze = useMutation({
    mutationFn: () => api<{ data: ImportJob; reused: boolean; message?: string }>("/imports", {
      method: "POST", json: { fileName: file!.name, csvText: file!.text, columnMapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)) },
    }),
    onSuccess: (r) => {
      setJob(r.data);
      if (r.reused) toast("info", r.message ?? "This file was already uploaded");
      setStep(r.data.status === "COMPLETED" ? "done" : "preview");
      qc.invalidateQueries({ queryKey: ["imports"] });
    },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const commit = useMutation({
    mutationFn: () => api<{ data: ImportJob; imported: number; skippedAsDuplicate: number; alreadyCommitted: boolean }>(`/imports/${job!.id}/commit`, { method: "POST" }),
    onSuccess: (r) => {
      setJob(r.data);
      setStep("done");
      toast("success", r.alreadyCommitted ? "This import was already completed" : `Imported ${r.imported} lead(s)${r.skippedAsDuplicate ? `, skipped ${r.skippedAsDuplicate} duplicate(s)` : ""}`);
      qc.invalidateQueries({ queryKey: ["imports"] });
      qc.invalidateQueries({ queryKey: ["leads"] });
    },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const rows = useQuery({
    queryKey: ["import-rows", job?.id, rowFilter, job?.status],
    enabled: !!job && (step === "preview" || step === "done"),
    queryFn: () => api<Page<ImportRow>>(`/imports/${job!.id}/rows?pageSize=100${rowFilter ? `&status=${rowFilter}` : ""}`),
  });

  const downloadErrors = async () => {
    const res = await fetch(`/api/v1/imports/${job!.id}/errors.csv`, { headers: { authorization: `Bearer ${tokenStore.get()}` } });
    if (!res.ok) return toast("error", "Could not download the report");
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: `${job!.fileName.replace(/\.csv$/i, "")}-problems.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };
  const reset = () => { setStep("upload"); setFile(null); setJob(null); setMapping({}); setRowFilter(""); };

  return (
    <>
      <PageHeader title="Import leads" description="Upload a CSV, map its columns, review problems, then import. The same file is never imported twice." />
      <ol className="mb-6 flex flex-wrap gap-2 text-sm" aria-label="Import steps">
        {(["upload", "map", "preview", "done"] as Step[]).map((s, i) => (
          <li key={s} aria-current={step === s ? "step" : undefined} className={cn("rounded-full px-3 py-1", step === s ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300")}>{i + 1}. {titleCase(s === "done" ? "results" : s)}</li>
        ))}
      </ol>

      {step === "upload" && (
        <Card>
          <label className="flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed border-slate-300 px-6 py-12 text-center hover:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500 dark:border-slate-700">
            <FileUp className="h-8 w-8 text-slate-400" aria-hidden />
            <span className="font-medium">Choose a CSV file</span>
            <span className="text-sm text-slate-500">Up to 5 MB / 10,000 rows. Comma, semicolon or tab separated.</span>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} aria-label="CSV file" />
          </label>
        </Card>
      )}

      {step === "map" && file && (
        <Card title={`Map columns — ${file.name}`} actions={<Badge>{headers.length} columns</Badge>}>
          <div className="grid gap-3 sm:grid-cols-2">
            {headers.map((h) => (
              <label key={h} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700">
                <span className="truncate font-medium">{h}</span>
                <Select aria-label={`Field for column ${h}`} className="w-48" value={mapping[h] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [h]: e.target.value }))}>
                  <option value="">Ignore column</option>
                  {FIELDS.map((f) => <option key={f} value={f}>{titleCase(f)}</option>)}
                </Select>
              </label>
            ))}
          </div>
          {mappingError && <p role="alert" className="mt-3 text-sm text-red-600">{mappingError}</p>}
          <div className="mt-4 flex justify-between"><Button variant="secondary" onClick={reset}>Back</Button><Button disabled={!!mappingError} loading={analyze.isPending} onClick={() => analyze.mutate()}>Check file</Button></div>
        </Card>
      )}

      {(step === "preview" || step === "done") && job && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-5">
            {[["Rows", job.totalRows, "gray"], ["Valid", job.validRows, "green"], ["Invalid", job.invalidRows, "red"], ["Duplicates", job.duplicateRows, "amber"], ["Imported", job.importedRows, "blue"]].map(([l, v, t]) => (
              <div key={l as string} className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900"><p className="text-xs uppercase text-slate-500">{l}</p><p className="text-xl font-semibold"><Badge tone={t as "gray"}>{v as number}</Badge></p></div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Select aria-label="Show rows" className="w-48" value={rowFilter} onChange={(e) => setRowFilter(e.target.value)}>
              <option value="">All rows</option>{["VALID", "INVALID", "DUPLICATE", "IMPORTED", "SKIPPED"].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
            </Select>
            <div className="flex gap-2">
              {(job.invalidRows > 0 || job.duplicateRows > 0) && <Button variant="secondary" onClick={downloadErrors}><Download className="h-4 w-4" aria-hidden />Problem rows (CSV)</Button>}
              {step === "preview" ? <Button disabled={job.validRows === 0} loading={commit.isPending} onClick={() => commit.mutate()}>Import {job.validRows} valid lead(s)</Button> : <Button onClick={reset}>Import another file</Button>}
            </div>
          </div>
          {rows.isLoading && <TableSkeleton />}
          {rows.error && <ErrorState error={rows.error} />}
          {rows.data && (rows.data.data.length === 0 ? <EmptyState title="No rows with this status" /> : (
            <Table>
              <thead className="bg-slate-50 dark:bg-slate-800/50"><tr><Th>Row</Th><Th>Status</Th><Th>Data</Th><Th>Problems / notes</Th><Th>Score</Th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.data.data.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2">{r.rowNumber}</td>
                    <td className="px-3 py-2"><Badge tone={r.status === "VALID" || r.status === "IMPORTED" ? "green" : r.status === "INVALID" ? "red" : "amber"}>{titleCase(r.status)}</Badge></td>
                    <td className="max-w-xs truncate px-3 py-2 text-xs text-slate-600 dark:text-slate-300" title={r.raw.map((c) => `${c.column}: ${c.value}`).join(" · ")}>{r.raw.map((c) => c.value).filter(Boolean).join(" · ")}</td>
                    <td className="px-3 py-2 text-xs">
                      {r.errors.map((e) => <p key={e} className="text-red-600">{e}</p>)}
                      {r.normalized?.warnings?.map((w) => <p key={w} className="text-amber-700">{w}</p>)}
                      {r.normalized?.duplicates?.filter((d) => !d.blocking).map((d, i) => <p key={i} className="text-amber-700">Possible duplicate ({d.match_type.replace("_", " + ")}, {Math.round(d.similarity * 100)}% similar)</p>)}
                    </td>
                    <td className="px-3 py-2">{r.normalized?.score?.score ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ))}
        </div>
      )}

      <div className="mt-10">
        <Card title="Import history">
          {history.isLoading ? <TableSkeleton rows={3} /> : history.error ? <ErrorState error={history.error} /> : !history.data?.data.length ? <EmptyState title="No imports yet" /> : (
            <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
              {history.data.data.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><span className="font-medium">{j.fileName}</span> <span className="text-xs text-slate-500">· {j.createdByName} · {fmtDateTime(j.createdAt)}</span></span>
                  <span className="flex items-center gap-2 text-xs"><Badge tone={j.status === "COMPLETED" ? "green" : "blue"}>{titleCase(j.status)}</Badge>{j.importedRows}/{j.totalRows} imported</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
