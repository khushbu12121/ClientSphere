"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import { Badge, EmptyState, ErrorState, Input, PageHeader, Pagination, Select, Table, TableSkeleton, Th } from "@/components/ui";
import { api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, titleCase } from "@/lib/format";
import { useUrlState } from "@/lib/hooks";
import type { AuditEntry } from "@/lib/types";

const ACTIONS = ["CREATE", "UPDATE", "DELETE", "ASSIGN", "CONVERT", "STAGE_CHANGE", "SENSITIVE_READ", "LOGIN", "LOGIN_FAILED", "LINK", "UNLINK"];

export default function AuditPage() {
  return <Suspense fallback={<TableSkeleton />}><Audit /></Suspense>;
}

function Audit() {
  const { user } = useAuth();
  const [s, set] = useUrlState(["action", "entityType", "entityId", "page"] as const);
  const q = useQuery({
    queryKey: ["audit", s], enabled: user?.role === "ADMIN", placeholderData: keepPreviousData,
    queryFn: () => api<Page<AuditEntry>>(`/audit-logs${qs({ action: s.action, entityType: s.entityType, entityId: s.entityId, page: s.page ?? 1, pageSize: 50 })}`),
  });
  if (user?.role !== "ADMIN") return <EmptyState title="Administrators only" message="The audit log is visible to CRM administrators." />;
  return (
    <>
      <PageHeader title="Audit log" description="Every change and every view of sensitive data. Opening this page is itself recorded." />
      <div className="mb-4 flex flex-wrap gap-3">
        <Select aria-label="Filter by action" className="w-48" value={s.action ?? ""} onChange={(e) => set({ action: e.target.value || undefined })}>
          <option value="">All actions</option>{ACTIONS.map((a) => <option key={a} value={a}>{titleCase(a)}</option>)}
        </Select>
        <Select aria-label="Filter by record type" className="w-48" value={s.entityType ?? ""} onChange={(e) => set({ entityType: e.target.value || undefined })}>
          <option value="">All record types</option>{["LEAD", "CONTACT", "COMPANY", "OPPORTUNITY", "TASK", "ACTIVITY", "USER", "IMPORT", "WORKFLOW", "INTEGRATION"].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
        </Select>
        <Input aria-label="Filter by record id" placeholder="Record id…" className="w-80" defaultValue={s.entityId} onBlur={(e) => set({ entityId: /^[0-9a-f-]{36}$/i.test(e.target.value) ? e.target.value : undefined })} />
      </div>
      {q.isLoading && <TableSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data?.data.length === 0 && <EmptyState title="No entries match" />}
      {q.data && q.data.data.length > 0 && (
        <>
          <Table>
            <thead className="bg-slate-50 dark:bg-slate-800/50"><tr><Th>When</Th><Th>Who</Th><Th>Action</Th><Th>Record</Th><Th>Details</Th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {q.data.data.map((a) => (
                <tr key={a.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{fmtDateTime(a.createdAt)}</td>
                  <td className="px-3 py-2">{a.actorName ?? <span className="text-slate-500">Automation / system</span>}</td>
                  <td className="px-3 py-2"><Badge tone={a.action === "SENSITIVE_READ" ? "amber" : a.action === "DELETE" ? "red" : "gray"}>{titleCase(a.action)}</Badge></td>
                  <td className="px-3 py-2 text-xs">{titleCase(a.entityType)}{a.entityId && <span className="block font-mono text-slate-500">{a.entityId.slice(0, 8)}…</span>}</td>
                  <td className="max-w-md truncate px-3 py-2 font-mono text-xs text-slate-600 dark:text-slate-300" title={JSON.stringify(a.changes)}>{a.changes ? JSON.stringify(a.changes) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={q.data.meta.page} totalPages={q.data.meta.totalPages} total={q.data.meta.total} onPage={(p) => set({ page: String(p) }, false)} />
        </>
      )}
    </>
  );
}
