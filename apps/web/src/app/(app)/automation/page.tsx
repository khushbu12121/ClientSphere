"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { useState } from "react";
import { ExecutionBadge } from "@/components/badges";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Select, Table, TableSkeleton, Th, errorMessage, useToast } from "@/components/ui";
import { api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, titleCase } from "@/lib/format";
import type { Execution, Workflow } from "@/lib/types";

function describeCondition(c: Record<string, unknown>) {
  const v = Array.isArray(c.value) ? c.value.join(" or ") : c.value;
  return `${titleCase(String(c.field))} ${String(c.op).replace(/_/g, " ")}${v === undefined ? "" : ` ${v}`}`;
}
function describeAction(a: Record<string, unknown>) {
  const delay = a.delayMinutes ? ` (after ${Math.round(Number(a.delayMinutes) / 60)} h)` : "";
  switch (a.type) {
    case "assign_owner": return `Assign owner${delay}`;
    case "change_status": return `Set status to ${titleCase(String(a.status))}${delay}`;
    case "create_task": return `Create task “${a.title}”${delay}`;
    case "send_sandbox_email": return `Send sandbox email “${a.subject}”${delay}`;
    case "schedule_follow_up": return `Follow-up task “${a.title}”${delay}`;
    case "create_activity": return `Log ${titleCase(String(a.activityType))} “${a.subject}”${delay}`;
    default: return String(a.type);
  }
}

export default function AutomationPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState("");
  const workflows = useQuery({ queryKey: ["workflows"], queryFn: () => api<{ data: Workflow[] }>("/workflows").then((r) => r.data) });
  const executions = useQuery({ queryKey: ["executions", status], queryFn: () => api<Page<Execution>>(`/automation/executions${qs({ status, pageSize: 50 })}`), refetchInterval: 10_000 });
  const toggle = useMutation({
    mutationFn: (w: Workflow) => api(`/workflows/${w.id}`, { method: "PATCH", json: { isActive: !w.isActive } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["workflows"] }); toast("success", "Workflow updated"); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const retry = useMutation({
    mutationFn: (id: string) => api(`/automation/executions/${id}/retry`, { method: "POST" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["executions"] }); toast("success", "Queued for retry — the worker picks it up within ~15 s"); },
    onError: (e) => toast("error", errorMessage(e)),
  });

  return (
    <>
      <PageHeader title="Automation" description="Workflows run in the background worker. Failed runs retry automatically (5 s, 20 s, 80 s) before they are marked dead." />
      <div className="space-y-6">
        <Card title="Workflows">
          {workflows.isLoading && <TableSkeleton rows={2} />}
          {workflows.error && <ErrorState error={workflows.error} />}
          {workflows.data?.length === 0 && <EmptyState title="No workflows" />}
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {workflows.data?.map((w) => (
              <li key={w.id} className="flex flex-wrap items-start justify-between gap-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{w.name} {!w.isActive && <Badge>Paused</Badge>}</p>
                  <p className="mt-0.5 text-xs text-slate-500">When <strong>{titleCase(w.trigger)}</strong>{w.conditions.length ? <> and {(w.conditions as Record<string, unknown>[]).map(describeCondition).join(", ")}</> : null}</p>
                  <ul className="mt-1 list-inside list-disc text-sm text-slate-600 dark:text-slate-300">{w.actions.map((a, i) => <li key={i}>{describeAction(a)}</li>)}</ul>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  {Object.keys(w.executionCounts ?? {}).length
                    ? Object.entries(w.executionCounts ?? {}).map(([s, n]) => <span key={s} className="flex items-center gap-1"><ExecutionBadge status={s} />{n}</span>)
                    : <span className="text-slate-400">no runs yet</span>}
                  {can("workflow:write") && <Button size="sm" variant="secondary" loading={toggle.isPending} onClick={() => toggle.mutate(w)}>{w.isActive ? "Pause" : "Activate"}</Button>}
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Execution history" actions={
          <Select aria-label="Filter executions by status" className="w-40" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>{["PENDING", "SUCCEEDED", "FAILED", "DEAD", "SKIPPED"].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>}>
          {executions.isLoading && <TableSkeleton rows={4} />}
          {executions.error && <ErrorState error={executions.error} />}
          {executions.data?.data.length === 0 && <EmptyState title="No executions" message={status ? "Nothing with this status." : "Create a lead with source “website” to see the routing workflow run."} />}
          {executions.data && executions.data.data.length > 0 && (
            <Table>
              <thead className="bg-slate-50 dark:bg-slate-800/50"><tr><Th>Workflow</Th><Th>Status</Th><Th>Attempts</Th><Th>Run at</Th><Th>Error / note</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {executions.data.data.map((e) => (
                  <tr key={e.id}>
                    <td className="px-3 py-2">{e.workflowName}</td>
                    <td className="px-3 py-2"><ExecutionBadge status={e.status} /></td>
                    <td className="px-3 py-2">{e.attempts}/{e.maxAttempts}</td>
                    <td className="px-3 py-2 text-xs">{fmtDateTime(e.runAt)}</td>
                    <td className="max-w-sm px-3 py-2 text-xs text-slate-600 dark:text-slate-300">{e.lastError ?? "—"}</td>
                    <td className="px-3 py-2">{can("workflow:write") && (e.status === "DEAD" || e.status === "FAILED") && (
                      <Button size="sm" variant="secondary" loading={retry.isPending && retry.variables === e.id} onClick={() => retry.mutate(e.id)}><RotateCw className="h-3.5 w-3.5" aria-hidden />Retry</Button>
                    )}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
