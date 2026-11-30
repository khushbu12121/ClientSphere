"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Pagination, SortHeader, Table, TableSkeleton, Th, errorMessage, useDebounced, useToast } from "@/components/ui";
import { ApiError, api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fullName } from "@/lib/format";
import { useUrlState } from "@/lib/hooks";
import type { Contact } from "@/lib/types";

export default function ContactsPage() {
  return <Suspense fallback={<TableSkeleton />}><ContactsList /></Suspense>;
}

function ContactsList() {
  const { can } = useAuth();
  const [s, set] = useUrlState(["q", "sort", "page", "ownerId"] as const);
  const [search, setSearch] = useState(s.q ?? "");
  const debounced = useDebounced(search);
  useEffect(() => { if ((debounced || undefined) !== s.q) set({ q: debounced || undefined }); }, [debounced, s.q, set]);
  const [creating, setCreating] = useState(false);
  const q = useQuery({
    queryKey: ["contacts", s],
    queryFn: () => api<Page<Contact>>(`/contacts${qs({ q: s.q, ownerId: s.ownerId, sort: s.sort ?? "lastName:asc", page: s.page ?? 1, pageSize: 20 })}`),
    placeholderData: keepPreviousData,
  });
  const showPhone = q.data?.data.some((c) => "phone" in c) ?? true;
  return (
    <>
      <PageHeader title="Contacts" description="People you work with — a contact can belong to several companies."
        actions={can("contact:write") && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" aria-hidden />New contact</Button>} />
      <div className="mb-4 flex gap-3" role="search">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden />
          <Input aria-label="Search contacts" placeholder="Search name or email…" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>
      {q.isLoading && <TableSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data?.data.length === 0 && <EmptyState title="No contacts found" />}
      {q.data && q.data.data.length > 0 && (
        <>
          <Table>
            <thead className="bg-slate-50 dark:bg-slate-800/50"><tr>
              <SortHeader label="Name" field="lastName" sort={s.sort} onSort={(v) => set({ sort: v })} />
              <Th>Job title</Th><Th>Email</Th>{showPhone && <Th>Phone</Th>}
              <SortHeader label="Created" field="createdAt" sort={s.sort} onSort={(v) => set({ sort: v })} />
            </tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {q.data.data.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-3 py-2.5"><Link href={`/contacts/${c.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-100">{fullName(c)}</Link></td>
                  <td className="px-3 py-2.5">{c.jobTitle ?? "—"}</td>
                  <td className="px-3 py-2.5">{c.email ?? "—"}</td>
                  {showPhone && <td className="px-3 py-2.5">{"phone" in c ? c.phone ?? "—" : <span className="text-slate-400">hidden</span>}</td>}
                  <td className="px-3 py-2.5 text-slate-500">{fmtDate(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={q.data.meta.page} totalPages={q.data.meta.totalPages} total={q.data.meta.total} onPage={(p) => set({ page: String(p) }, false)} />
        </>
      )}
      <CreateContactModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

const schema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email")]),
  phone: z.union([z.literal(""), z.string().trim().regex(/^(\+|00)[1-9][\d\s().-]{6,20}$/, "Use international format, e.g. +91 98765 43210")]),
  jobTitle: z.string().trim().max(120).optional(),
});
type Values = z.infer<typeof schema>;

function CreateContactModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const { register, handleSubmit, setError, reset, formState: { errors } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", phone: "" } });
  const create = useMutation({
    mutationFn: (v: Values) => api<{ data: Contact }>("/contacts", { method: "POST", json: { ...v, email: v.email || null, phone: v.phone || null } }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["contacts"] }); toast("success", "Contact created"); reset(); onClose(); router.push(`/contacts/${r.data.id}`); },
    onError: (e) => {
      if (e instanceof ApiError && e.body.code === "DUPLICATE") return setError("email", { message: "A contact with this email already exists" });
      if (e instanceof ApiError) for (const [f, m] of Object.entries(e.fieldErrors)) setError(f as keyof Values, { message: m });
      toast("error", errorMessage(e));
    },
  });
  return (
    <Modal open={open} onClose={onClose} title="New contact" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button form="create-contact" type="submit" loading={create.isPending}>Create contact</Button></>}>
      <form id="create-contact" onSubmit={handleSubmit((v) => create.mutate(v))} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" error={errors.firstName?.message} required>{(id, d) => <Input id={id} aria-describedby={d} invalid={!!errors.firstName} {...register("firstName")} />}</Field>
        <Field label="Last name" error={errors.lastName?.message} required>{(id, d) => <Input id={id} aria-describedby={d} invalid={!!errors.lastName} {...register("lastName")} />}</Field>
        <Field label="Email" error={errors.email?.message}>{(id, d) => <Input id={id} type="email" aria-describedby={d} invalid={!!errors.email} {...register("email")} />}</Field>
        <Field label="Phone" error={errors.phone?.message}>{(id, d) => <Input id={id} aria-describedby={d} invalid={!!errors.phone} {...register("phone")} />}</Field>
        <div className="sm:col-span-2"><Field label="Job title">{(id) => <Input id={id} {...register("jobTitle")} />}</Field></div>
      </form>
    </Modal>
  );
}
