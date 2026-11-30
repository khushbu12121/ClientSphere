"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { LeadStatusBadge, ScoreBadge } from "@/components/badges";
import { Button, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, Select, SortHeader, Table, TableSkeleton, Th, errorMessage, useDebounced, useToast } from "@/components/ui";
import { ApiError, api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fullName, titleCase } from "@/lib/format";
import { useOrgUsers, useUrlState } from "@/lib/hooks";
import type { Lead } from "@/lib/types";

const STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED", "CONVERTED"];

export default function LeadsPage() {
  return <Suspense fallback={<TableSkeleton />}><LeadsList /></Suspense>;
}

function LeadsList() {
  const { can } = useAuth();
  const [s, set] = useUrlState(["q", "status", "ownerId", "sort", "page", "source"] as const);
  const [search, setSearch] = useState(s.q ?? "");
  const debounced = useDebounced(search);
  useEffect(() => {
    if ((debounced || undefined) !== s.q) set({ q: debounced || undefined });
  }, [debounced, s.q, set]);
  const [creating, setCreating] = useState(false);
  const page = Number(s.page ?? 1);
  const users = useOrgUsers();
  const owner = (id: string | null) => (id ? users.data?.find((u) => u.id === id)?.fullName ?? "—" : "Unassigned");

  const q = useQuery({
    queryKey: ["leads", s],
    queryFn: () => api<Page<Lead>>(`/leads${qs({ q: s.q, status: s.status, ownerId: s.ownerId, source: s.source, sort: s.sort ?? "createdAt:desc", page, pageSize: 20 })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="Leads" description="Prospects before they become contacts and deals."
        actions={can("lead:write") && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden />New lead</Button>} />
      <div className="mb-4 flex flex-wrap gap-3" role="search">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
          <Input aria-label="Search leads by name, email or company" placeholder="Search name, email or company…" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select aria-label="Filter by status" className="w-44" value={s.status ?? ""} onChange={(e) => set({ status: e.target.value || undefined })}>
          <option value="">All statuses</option>
          {STATUSES.map((st) => <option key={st} value={st}>{titleCase(st)}</option>)}
        </Select>
        <Select aria-label="Filter by owner" className="w-44" value={s.ownerId ?? ""} onChange={(e) => set({ ownerId: e.target.value || undefined })}>
          <option value="">Any owner</option>
          <option value="me">Mine</option>
          <option value="unassigned">Unassigned</option>
        </Select>
      </div>

      {q.isLoading && <TableSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && q.data.data.length === 0 && <EmptyState title="No leads found" message={s.q || s.status || s.ownerId ? "Try clearing the filters." : "Create a lead or import a CSV file."} />}
      {q.data && q.data.data.length > 0 && (
        <>
          <Table>
            <thead className="bg-slate-50 dark:bg-slate-800/50">
              <tr>
                <SortHeader label="Name" field="lastName" sort={s.sort} onSort={(v) => set({ sort: v })} />
                <Th>Company</Th>
                <SortHeader label="Status" field="status" sort={s.sort} onSort={(v) => set({ sort: v })} />
                <SortHeader label="Score" field="score" sort={s.sort} onSort={(v) => set({ sort: v })} />
                <Th>Source</Th>
                <Th>Owner</Th>
                <SortHeader label="Created" field="createdAt" sort={s.sort} onSort={(v) => set({ sort: v })} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {q.data.data.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-3 py-2.5"><Link href={`/leads/${l.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-100">{fullName(l)}</Link><div className="text-xs text-slate-500">{l.email ?? l.phone}</div></td>
                  <td className="px-3 py-2.5">{l.companyName ?? "—"}</td>
                  <td className="px-3 py-2.5"><LeadStatusBadge status={l.status} /></td>
                  <td className="px-3 py-2.5"><ScoreBadge score={l.score} /></td>
                  <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">{titleCase(l.source)}</td>
                  <td className="px-3 py-2.5">{owner(l.ownerId)}</td>
                  <td className="px-3 py-2.5 text-slate-500">{fmtDate(l.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={q.data.meta.page} totalPages={q.data.meta.totalPages} total={q.data.meta.total} onPage={(p) => set({ page: String(p) }, false)} />
        </>
      )}
      <CreateLeadModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

const leadSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email")]),
  phone: z.union([z.literal(""), z.string().trim().regex(/^(\+|00)[1-9][\d\s().-]{6,20}$/, "Use international format, e.g. +91 98765 43210")]),
  companyName: z.string().trim().max(200).optional(),
  jobTitle: z.string().trim().max(120).optional(),
  source: z.string().default("manual"),
}).refine((v) => v.email || v.phone, { message: "Give an email or a phone number", path: ["email"] });
type LeadValues = z.infer<typeof leadSchema>;

function CreateLeadModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const { register, handleSubmit, setError, reset, formState: { errors } } = useForm<LeadValues>({ resolver: zodResolver(leadSchema), defaultValues: { source: "manual", email: "", phone: "" } });
  const create = useMutation({
    mutationFn: (v: LeadValues) => api<{ data: Lead }>("/leads", { method: "POST", json: { ...v, email: v.email || null, phone: v.phone || null } }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["leads"] }); toast("success", "Lead created"); reset(); onClose(); router.push(`/leads/${r.data.id}`); },
    onError: (e) => {
      if (e instanceof ApiError && e.body.code === "DUPLICATE") {
        setError("email", { message: "A lead with this email already exists" });
        return;
      }
      if (e instanceof ApiError) for (const [f, m] of Object.entries(e.fieldErrors)) setError(f as keyof LeadValues, { message: m });
      toast("error", errorMessage(e));
    },
  });
  return (
    <Modal open={open} onClose={onClose} title="New lead" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button form="create-lead" type="submit" loading={create.isPending}>Create lead</Button></>}>
      <form id="create-lead" onSubmit={handleSubmit((v) => create.mutate(v))} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" error={errors.firstName?.message} required>{(id, d) => <Input id={id} aria-describedby={d} invalid={!!errors.firstName} {...register("firstName")} />}</Field>
        <Field label="Last name" error={errors.lastName?.message} required>{(id, d) => <Input id={id} aria-describedby={d} invalid={!!errors.lastName} {...register("lastName")} />}</Field>
        <Field label="Email" error={errors.email?.message}>{(id, d) => <Input id={id} type="email" aria-describedby={d} invalid={!!errors.email} {...register("email")} />}</Field>
        <Field label="Phone" error={errors.phone?.message} hint="International format">{(id, d) => <Input id={id} aria-describedby={d} invalid={!!errors.phone} placeholder="+91 98765 43210" {...register("phone")} />}</Field>
        <Field label="Company">{(id) => <Input id={id} {...register("companyName")} />}</Field>
        <Field label="Job title">{(id) => <Input id={id} {...register("jobTitle")} />}</Field>
        <Field label="Source">{(id) => <Select id={id} {...register("source")}>{["manual", "website", "referral", "event", "webinar", "linkedin", "cold_call"].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>}</Field>
      </form>
    </Modal>
  );
}
