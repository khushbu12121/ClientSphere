"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRightLeft, Trash2, UserCheck } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ActivityTimeline } from "@/components/activity-timeline";
import { LeadStatusBadge, ScoreBadge } from "@/components/badges";
import { CustomFieldsCard } from "@/components/custom-fields";
import { Badge, Button, Card, ConfirmDialog, ErrorState, Field, Input, Modal, PageHeader, Select, Skeleton, errorMessage, useToast } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fullName, titleCase } from "@/lib/format";
import { useOrgUsers } from "@/lib/hooks";
import type { Lead } from "@/lib/types";

export default function LeadDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const users = useOrgUsers();
  const [assigning, setAssigning] = useState(false);
  const [converting, setConverting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const q = useQuery({ queryKey: ["lead", id], queryFn: () => api<{ data: Lead }>(`/leads/${id}`).then((r) => r.data) });

  const onError = (e: unknown) => {
    if (e instanceof ApiError && e.body.code === "VERSION_CONFLICT") { toast("error", "Someone else changed this lead. Reloaded the latest version."); qc.invalidateQueries({ queryKey: ["lead", id] }); return; }
    toast("error", errorMessage(e));
  };
  const update = useMutation({
    mutationFn: (patch: Partial<Lead>) => api<{ data: Lead }>(`/leads/${id}`, { method: "PATCH", json: { ...patch, version: q.data!.version } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["lead", id] }); qc.invalidateQueries({ queryKey: ["leads"] }); toast("success", "Lead updated"); },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api(`/leads/${id}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["leads"] }); toast("success", "Lead deleted"); router.replace("/leads"); },
    onError,
  });

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const lead = q.data!;
  const converted = lead.status === "CONVERTED";
  const ownerName = lead.ownerId ? users.data?.find((u) => u.id === lead.ownerId)?.fullName ?? "—" : "Unassigned";

  return (
    <>
      <Link href="/leads" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" aria-hidden />Leads</Link>
      <PageHeader title={fullName(lead)} description={[lead.jobTitle, lead.companyName].filter(Boolean).join(" · ") || undefined}
        actions={<>
          {can("lead:assign") && !converted && <Button variant="secondary" onClick={() => setAssigning(true)}><UserCheck className="h-4 w-4" aria-hidden />Assign</Button>}
          {can("lead:write") && can("contact:write") && !converted && lead.status !== "UNQUALIFIED" && <Button onClick={() => setConverting(true)}><ArrowRightLeft className="h-4 w-4" aria-hidden />Convert</Button>}
          {can("lead:delete") && <Button variant="ghost" onClick={() => setDeleting(true)} aria-label="Delete lead"><Trash2 className="h-4 w-4" /></Button>}
        </>} />

      {converted && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          Converted — this lead is read-only.{" "}
          {lead.convertedContactId && <Link className="underline" href={`/contacts/${lead.convertedContactId}`}>Contact</Link>}
          {lead.convertedOpportunityId && <> · <Link className="underline" href={`/opportunities/${lead.convertedOpportunityId}`}>Opportunity</Link></>}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-1">
          <Card title="Details">
            <dl className="space-y-3 text-sm">
              <Row label="Status">
                {can("lead:write") && !converted ? (
                  <Select aria-label="Change status" value={lead.status} disabled={update.isPending} onChange={(e) => update.mutate({ status: e.target.value as Lead["status"] })} className="w-44">
                    {["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED"].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                  </Select>
                ) : <LeadStatusBadge status={lead.status} />}
              </Row>
              <Row label="Email">{lead.email ? <a className="text-brand-700 hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a> : "—"}</Row>
              <Row label="Phone">{lead.phone ?? "—"}</Row>
              <Row label="Source">{titleCase(lead.source)}</Row>
              <Row label="Owner">{ownerName}</Row>
              <Row label="Created">{fmtDate(lead.createdAt)}</Row>
            </dl>
          </Card>
          <Card title="Lead score" actions={<ScoreBadge score={lead.score} />}>
            {lead.scoreFactors?.length ? (
              <ul className="space-y-1.5 text-sm">
                {lead.scoreFactors.map((f, i) => (
                  <li key={i} className="flex justify-between gap-2"><span className="text-slate-600 dark:text-slate-300">{f.reason}</span><Badge tone={f.points >= 0 ? "green" : "red"}>{f.points >= 0 ? "+" : ""}{f.points}</Badge></li>
                ))}
              </ul>
            ) : <p className="text-sm text-slate-500">Score was set manually. Imported leads show the factors behind their score.</p>}
          </Card>
          <CustomFieldsCard entityType="LEAD" entityId={lead.id} values={lead.customFields} editable={can("lead:write") && !converted} onSaved={() => qc.invalidateQueries({ queryKey: ["lead", id] })} />
        </div>
        <div className="lg:col-span-2">
          <Card title="Activity timeline"><ActivityTimeline parent={{ leadId: lead.id }} /></Card>
        </div>
      </div>

      <AssignModal open={assigning} onClose={() => setAssigning(false)} lead={lead} />
      <ConvertModal open={converting} onClose={() => setConverting(false)} lead={lead} />
      <ConfirmDialog open={deleting} danger title="Delete lead?" confirmLabel="Delete" loading={remove.isPending} onClose={() => setDeleting(false)} onConfirm={() => remove.mutate()}
        message={<>Delete <strong>{fullName(lead)}</strong>? The record is soft-deleted and kept in the audit history.</>} />
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3"><dt className="text-slate-500">{label}</dt><dd className="text-right">{children}</dd></div>;
}

function AssignModal({ open, onClose, lead }: { open: boolean; onClose: () => void; lead: Lead }) {
  const users = useOrgUsers();
  const qc = useQueryClient();
  const toast = useToast();
  const [ownerId, setOwnerId] = useState(lead.ownerId ?? "");
  const sales = (users.data ?? []).filter((u) => u.role === "SALES_REP" || u.role === "SALES_MANAGER");
  const assign = useMutation({
    mutationFn: () => api(`/leads/${lead.id}/assign`, { method: "POST", json: { ownerId, version: lead.version } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["lead", lead.id] }); toast("success", "Lead assigned"); onClose(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  return (
    <Modal open={open} onClose={onClose} title="Assign lead" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!ownerId} loading={assign.isPending} onClick={() => assign.mutate()}>Assign</Button></>}>
      <Field label="New owner" hint="Only active sales users can own leads.">
        {(id, d) => <Select id={id} aria-describedby={d} value={ownerId} onChange={(e) => setOwnerId(e.target.value)}><option value="">Choose…</option>{sales.map((u) => <option key={u.id} value={u.id}>{u.fullName} ({titleCase(u.role)})</option>)}</Select>}
      </Field>
    </Modal>
  );
}

function ConvertModal({ open, onClose, lead }: { open: boolean; onClose: () => void; lead: Lead }) {
  const qc = useQueryClient();
  const toast = useToast();
  const router = useRouter();
  const { can } = useAuth();
  const [withDeal, setWithDeal] = useState(can("opportunity:write"));
  const [name, setName] = useState(`${lead.companyName ?? fullName(lead)} — new deal`);
  const [amount, setAmount] = useState("0");
  const [close, setClose] = useState("");
  const convert = useMutation({
    mutationFn: () => api<{ data: { contactId: string; opportunityId: string | null; reusedContact: boolean } }>(`/leads/${lead.id}/convert`, {
      method: "POST", json: withDeal ? { createOpportunity: { name, amount: Number(amount), ...(close ? { expectedCloseDate: close } : {}) } } : {},
    }),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast("success", r.data.reusedContact ? "Converted — linked to the existing contact with this email" : "Lead converted");
      onClose();
      router.push(r.data.opportunityId ? `/opportunities/${r.data.opportunityId}` : `/contacts/${r.data.contactId}`);
    },
    onError: (e) => toast("error", errorMessage(e)),
  });
  const amountInvalid = withDeal && (!/^\d+(\.\d{1,2})?$/.test(amount));
  return (
    <Modal open={open} onClose={onClose} title="Convert lead" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={amountInvalid || (withDeal && !name.trim())} loading={convert.isPending} onClick={() => convert.mutate()}>Convert</Button></>}>
      <div className="space-y-4 text-sm">
        <p className="text-slate-600 dark:text-slate-300">Creates a contact{lead.companyName ? ` and links the company “${lead.companyName}” (created if it does not exist)` : ""}. Everything happens in one step — if anything fails, nothing is changed.</p>
        {can("opportunity:write") && <label className="flex items-center gap-2"><input type="checkbox" checked={withDeal} onChange={(e) => setWithDeal(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />Also create an opportunity</label>}
        {withDeal && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Deal name" required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field></div>
            <Field label="Amount (USD)" error={amountInvalid ? "Enter a number with at most 2 decimals" : undefined}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={amount} invalid={amountInvalid} onChange={(e) => setAmount(e.target.value)} />}</Field>
            <Field label="Expected close date">{(id) => <Input id={id} type="date" value={close} onChange={(e) => setClose(e.target.value)} />}</Field>
          </div>
        )}
      </div>
    </Modal>
  );
}
