"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ActivityTimeline } from "@/components/activity-timeline";
import { StageBadge } from "@/components/badges";
import { CustomFieldsCard } from "@/components/custom-fields";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtCompactMoney, fmtDate, fmtMoney, fullName } from "@/lib/format";
import type { Company } from "@/lib/types";

export default function CompanyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["company", id], queryFn: () => api<{ data: Company }>(`/companies/${id}`).then((r) => r.data) });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data!;
  return (
    <>
      <Link href="/companies" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="h-4 w-4" aria-hidden />Companies</Link>
      <PageHeader title={c.name} description={[c.industry, c.domain].filter(Boolean).join(" · ") || undefined} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6">
          <Card title="Company information">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Employees</dt><dd>{c.employeeCount?.toLocaleString() ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Annual revenue</dt><dd>{"annualRevenue" in c ? fmtCompactMoney(c.annualRevenue) : "Hidden"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Website</dt><dd>{c.website ?? "—"}</dd></div>
            </dl>
          </Card>
          <Card title={`Contacts (${c.contacts?.length ?? 0})`}>
            {!c.contacts?.length ? <EmptyState title="No contacts" /> : (
              <ul className="space-y-2 text-sm">{c.contacts.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <div><Link className="font-medium hover:underline" href={`/contacts/${p.id}`}>{fullName(p)}</Link><p className="text-xs text-slate-500">{p.jobTitle ?? "—"}{p.endedAt ? ` · former (until ${fmtDate(p.endedAt)})` : ""}</p></div>
                  {p.isPrimary && <Badge tone="blue">Primary</Badge>}
                </li>
              ))}</ul>
            )}
          </Card>
          <CustomFieldsCard entityType="COMPANY" entityId={c.id} values={c.customFields} editable={can("company:write")} onSaved={() => qc.invalidateQueries({ queryKey: ["company", id] })} />
        </div>
        <div className="space-y-6 lg:col-span-2">
          {can("opportunity:read") && (
            <Card title="Opportunities">
              {!c.opportunities?.length ? <EmptyState title="No opportunities" /> : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">{c.opportunities.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <Link className="font-medium hover:underline" href={`/opportunities/${o.id}`}>{o.name}</Link>
                    <span className="flex items-center gap-2"><StageBadge name={o.stageName} type={o.stageType} />{o.amount != null && <span className="w-24 text-right">{fmtMoney(o.amount)}</span>}</span>
                  </li>
                ))}</ul>
              )}
            </Card>
          )}
          <Card title="Activity timeline"><ActivityTimeline parent={{ companyId: c.id }} /></Card>
        </div>
      </div>
    </>
  );
}
