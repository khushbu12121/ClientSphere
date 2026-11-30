"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Suspense, useState } from "react";
import { PriorityBadge } from "@/components/badges";
import { Button, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, Select, Table, TableSkeleton, Textarea, Th, errorMessage, useToast } from "@/components/ui";
import { api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn, fmtDateTime, titleCase } from "@/lib/format";
import { useOrgUsers, useUrlState } from "@/lib/hooks";
import type { Task } from "@/lib/types";

export default function TasksPage() {
  return <Suspense fallback={<TableSkeleton />}><Tasks /></Suspense>;
}

function Tasks() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [s, set] = useUrlState(["view", "page"] as const);
  const view = s.view ?? "open";
  const [creating, setCreating] = useState(false);
  const filters = view === "overdue" ? { overdue: "true" } : view === "done" ? { status: "DONE" } : { status: "OPEN,IN_PROGRESS" };
  const q = useQuery({ queryKey: ["tasks", view, s.page], queryFn: () => api<Page<Task>>(`/tasks${qs({ ...filters, page: s.page ?? 1, pageSize: 25 })}`), placeholderData: keepPreviousData });
  const toggle = useMutation({
    mutationFn: (t: Task) => api(`/tasks/${t.id}`, { method: "PATCH", json: { status: t.status === "DONE" ? "OPEN" : "DONE" } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["tasks"] }); qc.invalidateQueries({ queryKey: ["dashboard"] }); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Tasks" actions={can("task:write") && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden />New task</Button>} />
      <div role="tablist" aria-label="Task views" className="mb-4 inline-flex rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
        {[["open", "Open"], ["overdue", "Overdue"], ["done", "Completed"]].map(([v, label]) => (
          <button key={v} role="tab" aria-selected={view === v} onClick={() => set({ view: v })}
            className={cn("rounded-md px-3 py-1.5 text-sm font-medium focus-visible:ring-2 focus-visible:ring-brand-500", view === v ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>{label}</button>
        ))}
      </div>
      {q.isLoading && <TableSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data?.data.length === 0 && <EmptyState title={view === "overdue" ? "Nothing overdue" : "No tasks here"} />}
      {q.data && q.data.data.length > 0 && (
        <>
          <Table>
            <thead className="bg-slate-50 dark:bg-slate-800/50"><tr><Th className="w-10"><span className="sr-only">Done</span></Th><Th>Task</Th><Th>Priority</Th><Th>Due</Th><Th>Assignee</Th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {q.data.data.map((t) => (
                <tr key={t.id}>
                  <td className="px-3 py-2.5"><input type="checkbox" className="h-4 w-4 rounded" checked={t.status === "DONE"} disabled={!can("task:write") || toggle.isPending}
                    onChange={() => toggle.mutate(t)} aria-label={t.status === "DONE" ? `Reopen ${t.title}` : `Mark ${t.title} as done`} /></td>
                  <td className="px-3 py-2.5"><p className={cn("font-medium", t.status === "DONE" && "text-slate-400 line-through")}>{t.title}</p>{t.description && <p className="text-xs text-slate-500">{t.description}</p>}</td>
                  <td className="px-3 py-2.5"><PriorityBadge priority={t.priority} /></td>
                  <td className={cn("px-3 py-2.5", t.isOverdue && "font-medium text-red-600")}>{t.isOverdue && "Overdue · "}{fmtDateTime(t.dueAt)}</td>
                  <td className="px-3 py-2.5">{t.assigneeName ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={q.data.meta.page} totalPages={q.data.meta.totalPages} total={q.data.meta.total} onPage={(p) => set({ page: String(p) }, false)} />
        </>
      )}
      <CreateTaskModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function CreateTaskModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const users = useOrgUsers();
  const [v, setV] = useState({ title: "", description: "", dueAt: "", remindAt: "", priority: "MEDIUM", assigneeId: "" });
  const [error, setError] = useState<string>();
  const assignable = (users.data ?? []).filter((u) => u.id === user?.id || user?.role === "ADMIN" || (user?.role === "SALES_MANAGER" && u.teamIds.some((t) => user.managedTeamIds.includes(t))));
  const create = useMutation({
    mutationFn: () => api("/tasks", { method: "POST", json: {
      title: v.title, description: v.description || null, priority: v.priority, assigneeId: v.assigneeId || undefined,
      dueAt: v.dueAt ? new Date(v.dueAt).toISOString() : null, remindAt: v.remindAt ? new Date(v.remindAt).toISOString() : null,
    } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["tasks"] }); toast("success", "Task created"); setV({ title: "", description: "", dueAt: "", remindAt: "", priority: "MEDIUM", assigneeId: "" }); onClose(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const submit = () => {
    if (!v.title.trim()) return setError("Title is required");
    if (v.remindAt && v.dueAt && v.remindAt > v.dueAt) return setError("The reminder must be before the due date");
    setError(undefined);
    create.mutate();
  };
  const bind = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((p) => ({ ...p, [k]: e.target.value })) });
  return (
    <Modal open={open} onClose={onClose} title="New task" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={create.isPending} onClick={submit}>Create task</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Title" error={error} required>{(id, d) => <Input id={id} aria-describedby={d} {...bind("title")} />}</Field></div>
        <div className="sm:col-span-2"><Field label="Description">{(id) => <Textarea id={id} rows={2} {...bind("description")} />}</Field></div>
        <Field label="Due">{(id) => <Input id={id} type="datetime-local" {...bind("dueAt")} />}</Field>
        <Field label="Reminder">{(id) => <Input id={id} type="datetime-local" {...bind("remindAt")} />}</Field>
        <Field label="Priority">{(id) => <Select id={id} {...bind("priority")}>{["LOW", "MEDIUM", "HIGH", "URGENT"].map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}</Select>}</Field>
        <Field label="Assignee">{(id) => <Select id={id} {...bind("assigneeId")}><option value="">Me</option>{assignable.filter((u) => u.id !== user?.id).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</Select>}</Field>
      </div>
    </Modal>
  );
}
