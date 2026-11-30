"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ActivityTimeline } from "@/components/activity-timeline";
import { StageBadge } from "@/components/badges";
import { CustomFieldsCard } from "@/components/custom-fields";
import { Button, Card, ErrorState, Field, Input, Modal, PageHeader, Select, Skeleton, errorMessage, useToast } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtDateTime, fmtMoney, fullName } from "@/lib/format";
import { useOrgUsers, usePipelines } from "@/lib/hooks";
import type { Opportunity } from "@/lib/types";

export default function OpportunityPage() {
  const { id } = useParams<{ id: string }>();
  const { can, user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const pipelines = usePipelines();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ["opportunity", id], queryFn: () => api<{ data: Opportunity }>(`/opportunities/${id}`).then((r) => r.data) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["opportunity", id] }); qc.invalidateQueries({ queryKey: ["board"] }); };
  const onError = (e: unknown) => {
    if (e instanceof ApiError && e.body.code === "VERSION_CONFLICT") { toast("error", "Someone else changed this deal. Showing the latest version."); refresh(); return; }
    toast("error", errorMessage(e));
  };
  const [lostStage, setLostStage] = useState<string | null>(null);
  const [lostReason, setLostReason] = useState("");
  const stage = useMutation({
    mutationFn: (v: { stageId: string; lostReason?: string }) => api(`/opportunities/${id}/stage`, { method: "PATCH", json: { stageId: v.stageId, version: q.data!.version, lostReason: v.lostReason } }),
    onSuccess: () => { toast("success", "Stage updated"); refresh(); },
    onError,
  });
  const changeStage = (stageId: string, stages: { id: string; stageType: string }[]) => {
    if (stages.find((s) => s.id === stageId)?.stageType === "LOST") { setLostReason(""); setLostStage(stageId); return; }
    stage.mutate({ stageId });
  };
  const removeCollab = useMutation({
    mutationFn: (userId: string) => api(`/opportunities/${id}/collaborators/${userId}`, { method: "DELETE" }),
    onSuccess: () => { toast("success", "Removed from deal team"); refresh(); },
    onError,
  });

  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data!;
  const stages = pipelines.data?.find((p) => p.id === o.pipelineId)?.stages ?? [];
  const canManageTeam = o.ownerId === user?.id || user?.role === "ADMIN" || user?.role === "SALES_MANAGER";

  return (
    <>
      <Link href="/pipeline" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" aria-hidden />Pipeline</Link>
      <PageHeader title={o.name} description={o.company ? `with ${o.company.name}` : undefined}
        actions={can("opportunity:write") && <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6">
          <Card title="Deal">
            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-2"><dt className="text-slate-500">Stage</dt><dd>
                {can("opportunity:write") && stages.length ? (
                  <Select aria-label="Change stage" className="w-44" value={o.stageId} disabled={stage.isPending} onChange={(e) => changeStage(e.target.value, stages)}>
                    {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                ) : o.stage && <StageBadge name={o.stage.name} type={o.stage.stageType} />}
              </dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Amount</dt><dd className="font-semibold">{o.amount != null ? fmtMoney(o.amount) : "Hidden"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Probability</dt><dd>{o.probability}%</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Expected close</dt><dd>{fmtDate(o.expectedCloseDate)}</dd></div>
              {o.closedAt && <div className="flex justify-between"><dt className="text-slate-500">Closed</dt><dd>{fmtDate(o.closedAt)}</dd></div>}
              {o.lostReason && <div className="flex justify-between gap-2"><dt className="text-slate-500">Lost reason</dt><dd className="text-right">{o.lostReason}</dd></div>}
            </dl>
          </Card>
          <Card title="Deal team" actions={canManageTeam && can("opportunity:write") && <Button size="sm" variant="secondary" onClick={() => setAdding(true)}><UserPlus className="h-3.5 w-3.5" aria-hidden />Add</Button>}>
            <ul className="space-y-2 text-sm">
              {(o.collaborators ?? []).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2">
                  <span>{c.fullName} <span className="text-xs text-slate-500">· {c.role}{c.splitPercent ? ` · ${c.splitPercent}%` : ""}</span></span>
                  {canManageTeam && <button className="rounded p-1 text-slate-400 hover:text-red-600" aria-label={`Remove ${c.fullName}`} onClick={() => removeCollab.mutate(c.id)}><X className="h-4 w-4" /></button>}
                </li>
              ))}
              {!o.collaborators?.length && <li className="text-slate-500">Only the owner works this deal.</li>}
            </ul>
          </Card>
          <Card title="Contacts">
            <ul className="space-y-1 text-sm">{(o.contacts ?? []).map((c) => <li key={c.id}><Link className="hover:underline" href={`/contacts/${c.id}`}>{fullName(c)}</Link>{c.role && <span className="text-xs text-slate-500"> · {c.role}</span>}</li>)}</ul>
            {!o.contacts?.length && <p className="text-sm text-slate-500">No contacts on this deal.</p>}
          </Card>
          <CustomFieldsCard entityType="OPPORTUNITY" entityId={o.id} values={o.customFields} editable={can("opportunity:write")} onSaved={refresh} />
        </div>
        <div className="space-y-6 lg:col-span-2">
          <Card title="Stage history">
            <ol className="space-y-2 text-sm">
              {(o.history ?? []).map((h) => (
                <li key={h.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{h.fromStage ? <>{h.fromStage} → <strong>{h.toStage}</strong></> : <>Created in <strong>{h.toStage}</strong></>}</span>
                  <span className="text-xs text-slate-500">{h.changedBy ?? "System"} · {fmtDateTime(h.changedAt)}</span>
                </li>
              ))}
            </ol>
          </Card>
          <Card title="Activity timeline"><ActivityTimeline parent={{ opportunityId: o.id }} /></Card>
        </div>
      </div>
      <AddCollaborator open={adding} onClose={() => setAdding(false)} opp={o} onDone={refresh} />
      <EditDeal open={editing} onClose={() => setEditing(false)} opp={o} onDone={refresh} />
      <Modal open={!!lostStage} onClose={() => setLostStage(null)} title="Why was this deal lost?"
        footer={<><Button variant="secondary" onClick={() => setLostStage(null)}>Cancel</Button><Button variant="danger" disabled={lostReason.trim().length < 3} onClick={() => { stage.mutate({ stageId: lostStage!, lostReason: lostReason.trim() }); setLostStage(null); }}>Mark as lost</Button></>}>
        <Field label="Lost reason" hint="Required — used in win/loss analytics." required>{(fid, d) => <Input id={fid} aria-describedby={d} value={lostReason} onChange={(e) => setLostReason(e.target.value)} />}</Field>
      </Modal>
    </>
  );
}

function AddCollaborator({ open, onClose, opp, onDone }: { open: boolean; onClose: () => void; opp: Opportunity; onDone: () => void }) {
  const users = useOrgUsers();
  const toast = useToast();
  const [userId, setUserId] = useState("");
  const [split, setSplit] = useState("0");
  const taken = new Set([opp.ownerId, ...(opp.collaborators ?? []).map((c) => c.id)]);
  const add = useMutation({
    mutationFn: () => api(`/opportunities/${opp.id}/collaborators`, { method: "POST", json: { userId, splitPercent: Number(split) } }),
    onSuccess: () => { toast("success", "Added to deal team"); onDone(); onClose(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  return (
    <Modal open={open} onClose={onClose} title="Add to deal team" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!userId} loading={add.isPending} onClick={() => add.mutate()}>Add</Button></>}>
      <div className="space-y-4">
        <Field label="Sales rep" required>{(id) => <Select id={id} value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Choose…</option>
          {(users.data ?? []).filter((u) => (u.role === "SALES_REP" || u.role === "SALES_MANAGER") && !taken.has(u.id)).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</Select>}</Field>
        <Field label="Revenue split %" hint="All splits on a deal together may not exceed 100%.">{(id, d) => <Input id={id} aria-describedby={d} type="number" min={0} max={100} value={split} onChange={(e) => setSplit(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

function EditDeal({ open, onClose, opp, onDone }: { open: boolean; onClose: () => void; opp: Opportunity; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(opp.name);
  const [amount, setAmount] = useState(String(opp.amount ?? ""));
  const [probability, setProbability] = useState(String(opp.probability));
  const [close, setClose] = useState(opp.expectedCloseDate ?? "");
  const amountOk = opp.amount == null || /^\d+(\.\d{1,2})?$/.test(amount);
  const save = useMutation({
    mutationFn: () => api(`/opportunities/${opp.id}`, { method: "PATCH", json: {
      name, probability: Number(probability), expectedCloseDate: close || null, version: opp.version, ...(opp.amount != null ? { amount: Number(amount) } : {}),
    } }),
    onSuccess: () => { toast("success", "Deal updated"); onDone(); onClose(); },
    onError: (e) => toast("error", e instanceof ApiError && e.body.code === "VERSION_CONFLICT" ? "Someone else changed this deal first. Close and reopen to see their changes." : errorMessage(e)),
  });
  return (
    <Modal open={open} onClose={onClose} title="Edit deal" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!name.trim() || !amountOk} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Name" required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field></div>
        {opp.amount != null && <Field label="Amount (USD)" error={amountOk ? undefined : "At most 2 decimals"}>{(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={amount} invalid={!amountOk} onChange={(e) => setAmount(e.target.value)} />}</Field>}
        <Field label="Probability %">{(id) => <Input id={id} type="number" min={0} max={100} value={probability} onChange={(e) => setProbability(e.target.value)} />}</Field>
        <Field label="Expected close">{(id) => <Input id={id} type="date" value={close} onChange={(e) => setClose(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}
