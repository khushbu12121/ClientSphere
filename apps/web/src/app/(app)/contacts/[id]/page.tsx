"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Link2, Mail, Unlink } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ActivityTimeline } from "@/components/activity-timeline";
import { CustomFieldsCard } from "@/components/custom-fields";
import { SendEmailModal } from "@/components/send-email";
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, PageHeader, Select, Skeleton, errorMessage, useToast } from "@/components/ui";
import { api, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtMoney, fullName } from "@/lib/format";
import type { Company, Contact } from "@/lib/types";

export default function ContactDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [linking, setLinking] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const q = useQuery({ queryKey: ["contact", id], queryFn: () => api<{ data: Contact }>(`/contacts/${id}`).then((r) => r.data) });
  const unlink = useMutation({
    mutationFn: (companyId: string) => api(`/contacts/${id}/companies/${companyId}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["contact", id] }); toast("success", "Company unlinked"); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data!;
  return (
    <>
      <Link href="/contacts" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" aria-hidden />Contacts</Link>
      <PageHeader title={fullName(c)} description={c.jobTitle ?? undefined}
        actions={can("activity:write") && c.email && <Button variant="secondary" onClick={() => setEmailing(true)}><Mail className="h-4 w-4" aria-hidden />Send email (sandbox)</Button>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6">
          <Card title="Contact details">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Email</dt><dd>{c.email ?? "—"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Phone</dt><dd>{"phone" in c ? c.phone ?? "—" : <span className="text-slate-400">Hidden for your role</span>}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-slate-500">Since</dt><dd>{fmtDate(c.createdAt)}</dd></div>
            </dl>
          </Card>
          <Card title="Companies" actions={can("contact:write") && <Button size="sm" variant="secondary" onClick={() => setLinking(true)}><Link2 className="h-3.5 w-3.5" aria-hidden />Link</Button>}>
            {!c.companies?.length ? <EmptyState title="No companies linked" /> : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {c.companies.map((co) => (
                  <li key={co.id} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <Link href={`/companies/${co.id}`} className="text-sm font-medium hover:underline">{co.name}</Link>
                      <p className="text-xs text-slate-500">{co.jobTitle ?? "—"}{co.endedAt ? ` · until ${fmtDate(co.endedAt)}` : ""}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      {co.isPrimary && <Badge tone="blue">Primary</Badge>}
                      {can("contact:write") && <Button size="sm" variant="ghost" aria-label={`Unlink ${co.name}`} onClick={() => unlink.mutate(co.id)}><Unlink className="h-3.5 w-3.5" /></Button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {c.opportunities && c.opportunities.length > 0 && (
            <Card title="Opportunities">
              <ul className="space-y-2 text-sm">{c.opportunities.map((o) => (
                <li key={o.id} className="flex justify-between gap-2"><Link className="hover:underline" href={`/opportunities/${o.id}`}>{o.name}</Link><span className="text-slate-500">{o.stageName}{o.amount != null ? ` · ${fmtMoney(o.amount)}` : ""}</span></li>
              ))}</ul>
            </Card>
          )}
          <CustomFieldsCard entityType="CONTACT" entityId={c.id} values={c.customFields} editable={can("contact:write")} onSaved={() => qc.invalidateQueries({ queryKey: ["contact", id] })} />
        </div>
        <div className="lg:col-span-2"><Card title="Activity timeline"><ActivityTimeline parent={{ contactId: c.id }} /></Card></div>
      </div>
      <LinkCompanyModal open={linking} onClose={() => setLinking(false)} contactId={c.id} />
      <SendEmailModal open={emailing} onClose={() => setEmailing(false)} recipient={{ contactId: c.id }} to={c.email ?? ""} />
    </>
  );
}

function LinkCompanyModal({ open, onClose, contactId }: { open: boolean; onClose: () => void; contactId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [companyId, setCompanyId] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);
  const companies = useQuery({ queryKey: ["companies", "picker"], queryFn: () => api<Page<Company>>("/companies?pageSize=100&sort=name:asc"), enabled: open });
  const link = useMutation({
    mutationFn: () => api(`/contacts/${contactId}/companies`, { method: "POST", json: { companyId, jobTitle: jobTitle || null, isPrimary } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["contact", contactId] }); toast("success", "Company linked"); onClose(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  return (
    <Modal open={open} onClose={onClose} title="Link to a company" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!companyId} loading={link.isPending} onClick={() => link.mutate()}>Link</Button></>}>
      <div className="space-y-4">
        <Field label="Company" required>{(id) => <Select id={id} value={companyId} onChange={(e) => setCompanyId(e.target.value)}><option value="">Choose…</option>{companies.data?.data.map((co) => <option key={co.id} value={co.id}>{co.name}</option>)}</Select>}</Field>
        <Field label="Job title at this company">{(id) => <Input id={id} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />}</Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />Make this the primary company</label>
      </div>
    </Modal>
  );
}
