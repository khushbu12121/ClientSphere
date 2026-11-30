"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Button, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, SortHeader, Table, TableSkeleton, Th, errorMessage, useDebounced, useToast } from "@/components/ui";
import { ApiError, api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtCompactMoney } from "@/lib/format";
import { useUrlState } from "@/lib/hooks";
import type { Company } from "@/lib/types";

export default function CompaniesPage() {
  return <Suspense fallback={<TableSkeleton />}><CompaniesList /></Suspense>;
}

function CompaniesList() {
  const { can } = useAuth();
  const [s, set] = useUrlState(["q", "sort", "page"] as const);
  const [search, setSearch] = useState(s.q ?? "");
  const debounced = useDebounced(search);
  useEffect(() => { if ((debounced || undefined) !== s.q) set({ q: debounced || undefined }); }, [debounced, s.q, set]);
  const [creating, setCreating] = useState(false);
  const q = useQuery({
    queryKey: ["companies", s],
    queryFn: () => api<Page<Company>>(`/companies${qs({ q: s.q, sort: s.sort ?? "name:asc", page: s.page ?? 1, pageSize: 20 })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Companies" actions={can("company:write") && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden />New company</Button>} />
      <div className="mb-4 relative" role="search">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
        <Input aria-label="Search companies" placeholder="Search name or domain…" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {q.isLoading && <TableSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data?.data.length === 0 && <EmptyState title="No companies found" />}
      {q.data && q.data.data.length > 0 && (
        <>
          <Table>
            <thead className="bg-slate-50 dark:bg-slate-800/50"><tr>
              <SortHeader label="Name" field="name" sort={s.sort} onSort={(v) => set({ sort: v })} />
              <Th>Domain</Th><Th>Industry</Th>
              <SortHeader label="Employees" field="employeeCount" sort={s.sort} onSort={(v) => set({ sort: v })} />
              <SortHeader label="Revenue" field="annualRevenue" sort={s.sort} onSort={(v) => set({ sort: v })} />
            </tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {q.data.data.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-3 py-2.5"><Link href={`/companies/${c.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-100">{c.name}</Link></td>
                  <td className="px-3 py-2.5">{c.domain ?? "—"}</td>
                  <td className="px-3 py-2.5">{c.industry ?? "—"}</td>
                  <td className="px-3 py-2.5">{c.employeeCount?.toLocaleString() ?? "—"}</td>
                  <td className="px-3 py-2.5">{"annualRevenue" in c ? fmtCompactMoney(c.annualRevenue) : <span className="text-slate-400">hidden</span>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={q.data.meta.page} totalPages={q.data.meta.totalPages} total={q.data.meta.total} onPage={(p) => set({ page: String(p) }, false)} />
        </>
      )}
      <CreateCompanyModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function CreateCompanyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const [v, setV] = useState({ name: "", domain: "", industry: "", employeeCount: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () => api<{ data: Company }>("/companies", { method: "POST", json: { name: v.name, domain: v.domain || null, industry: v.industry || null, employeeCount: v.employeeCount ? Number(v.employeeCount) : null } }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["companies"] }); toast("success", "Company created"); onClose(); router.push(`/companies/${r.data.id}`); },
    onError: (e) => {
      if (e instanceof ApiError && e.body.code === "DUPLICATE") return setErrors({ domain: "A company with this domain already exists" });
      if (e instanceof ApiError) setErrors(e.fieldErrors);
      toast("error", errorMessage(e));
    },
  });
  const submit = () => {
    const errs: Record<string, string> = {};
    if (!v.name.trim()) errs.name = "Name is required";
    if (v.employeeCount && !/^\d+$/.test(v.employeeCount)) errs.employeeCount = "Whole number";
    setErrors(errs);
    if (!Object.keys(errs).length) create.mutate();
  };
  const input = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV((p) => ({ ...p, [k]: e.target.value })), invalid: !!errors[k] });
  return (
    <Modal open={open} onClose={onClose} title="New company" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={create.isPending} onClick={submit}>Create company</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Name" error={errors.name} required>{(id, d) => <Input id={id} aria-describedby={d} {...input("name")} />}</Field></div>
        <Field label="Domain" error={errors.domain} hint="e.g. example.com">{(id, d) => <Input id={id} aria-describedby={d} {...input("domain")} />}</Field>
        <Field label="Industry">{(id) => <Input id={id} {...input("industry")} />}</Field>
        <Field label="Employees" error={errors.employeeCount}>{(id, d) => <Input id={id} inputMode="numeric" aria-describedby={d} {...input("employeeCount")} />}</Field>
      </div>
    </Modal>
  );
}
