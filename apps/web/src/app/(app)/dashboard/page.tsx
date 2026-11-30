"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PriorityBadge } from "@/components/badges";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton, StatCard } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtCompactMoney, fmtDate, fmtMoney, fmtPercent, fmtRelative, titleCase } from "@/lib/format";
import type { Dashboard } from "@/lib/types";

const recordLink = (a: { leadId?: string | null; contactId?: string | null; companyId?: string | null; opportunityId?: string | null }) =>
  a.opportunityId ? `/opportunities/${a.opportunityId}` : a.contactId ? `/contacts/${a.contactId}` : a.companyId ? `/companies/${a.companyId}` : a.leadId ? `/leads/${a.leadId}` : null;

export default function DashboardPage() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api<{ data: Dashboard }>("/dashboard").then((r) => r.data) });

  return (
    <>
      <PageHeader title={`Good to see you, ${user?.fullName.split(" ")[0]}`} description="Figures include only the records you are allowed to see." />
      {q.isLoading && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && <DashboardBody d={q.data} />}
    </>
  );
}

function DashboardBody({ d }: { d: Dashboard }) {
  const forecastMonths = d.forecast?.available ? Object.entries(d.forecast.by_month).map(([month, v]) => ({ month, Commit: v.commit, "Best case": v.best_case, Pipeline: v.pipeline })) : [];
  return (
    <div className="space-y-6">
      {d.leads && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Total leads" value={d.leads.total} sub={`${d.leads.createdInPeriod} in period`} />
          <StatCard label="New leads" value={d.leads.new} tone="purple" sub="awaiting contact" />
          <StatCard label="Qualified leads" value={d.leads.qualified} tone="green" sub={`${d.leads.contacted} contacted`} />
          <StatCard label="Conversion rate" value={fmtPercent(d.leads.conversionRate)} tone="amber" sub={d.leads.conversionRate == null ? "no leads in period" : `${d.leads.converted} converted`} />
        </div>
      )}
      {d.pipeline && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Open opportunities" value={d.pipeline.openOpportunities} sub={`${d.pipeline.totalOpportunities} total`} />
          <StatCard label="Pipeline value" value={d.pipeline.pipelineValue == null ? "Hidden" : fmtMoney(d.pipeline.pipelineValue)} tone="purple" sub="open deals" />
          <StatCard label="Won deals" value={d.pipeline.wonInPeriod.count} tone="green" sub={d.pipeline.wonInPeriod.amount == null ? "in period" : fmtMoney(d.pipeline.wonInPeriod.amount)} />
          <StatCard label="Lost deals" value={d.pipeline.lostInPeriod.count} tone="red" sub={`win rate ${fmtPercent(d.pipeline.winRate)}`} />
        </div>
      )}

      {(d.pipeline || d.forecast) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {d.pipeline && (
            <Card title="Pipeline by stage">
              <div className="h-64" role="img" aria-label="Bar chart of open deal value by pipeline stage">
                <ResponsiveContainer>
                  <BarChart data={d.pipeline.byStage.map((s) => ({ stage: s.stage, Value: s.amount ?? 0, Deals: s.count }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="stage" tick={{ fontSize: 11 }} interval={0} angle={-15} height={50} />
                    <YAxis tickFormatter={(v: number) => fmtCompactMoney(v)} tick={{ fontSize: 11 }} />
                    <Tooltip cursor={{ fill: "rgba(148,163,184,0.15)" }} formatter={(v: number, n) => (n === "Value" ? fmtMoney(v) : v)} />
                    <Bar dataKey="Value" fill="#3b6ef6" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}
          <Card title="Sales forecast" actions={d.forecast?.available ? <Badge tone="blue">weighted {fmtMoney(d.forecast.totals.weighted)}</Badge> : null}>
            {!d.forecast ? null : !d.forecast.available ? (
              <EmptyState title="Forecast unavailable" message={d.forecast.reason} />
            ) : forecastMonths.length === 0 ? (
              <EmptyState title="No deals expected to close in this period" />
            ) : (
              <>
                <div className="h-56" role="img" aria-label="Stacked bar chart of forecast by month: commit, best case and pipeline">
                  <ResponsiveContainer>
                    <BarChart data={forecastMonths}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tickFormatter={(v: number) => fmtCompactMoney(v)} tick={{ fontSize: 11 }} />
                      <Tooltip cursor={{ fill: "rgba(148,163,184,0.15)" }} formatter={(v: number) => fmtMoney(v)} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="Commit" stackId="f" fill="#16a34a" isAnimationActive={false} />
                      <Bar dataKey="Best case" stackId="f" fill="#3b6ef6" isAnimationActive={false} />
                      <Bar dataKey="Pipeline" stackId="f" fill="#94a3b8" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {d.forecast.excluded_overdue.count > 0 && (
                  <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    {d.forecast.excluded_overdue.count} open deal(s) worth {fmtMoney(d.forecast.excluded_overdue.amount)} have a close date in the past and are excluded. Update their dates.
                  </p>
                )}
              </>
            )}
          </Card>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {d.recentActivities && (
          <Card title="Recent activity">
            {d.recentActivities.length === 0 ? <EmptyState title="No activity yet" /> : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {d.recentActivities.map((a) => {
                  const href = recordLink(a);
                  return (
                    <li key={a.id} className="flex items-start gap-3 py-2.5">
                      <Badge tone="gray">{titleCase(a.type)}</Badge>
                      <div className="min-w-0 flex-1">
                        {href ? <Link href={href} className="block truncate text-sm font-medium hover:underline">{a.subject}</Link> : <p className="truncate text-sm font-medium">{a.subject}</p>}
                        <p className="text-xs text-slate-500">{a.ownerName ?? "Automation"} · {fmtRelative(a.occurredAt)}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        )}
        {d.tasksDue && (
          <Card title="My tasks due this week" actions={<Link href="/tasks" className="text-xs font-medium text-brand-600 hover:underline">All tasks</Link>}>
            {d.tasksDue.length === 0 ? <EmptyState title="Nothing due" message="You're all caught up." /> : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {d.tasksDue.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{t.title}</p>
                      <p className={t.isOverdue ? "text-xs font-medium text-red-600" : "text-xs text-slate-500"}>{t.isOverdue ? "Overdue · " : ""}{fmtDate(t.dueAt)}</p>
                    </div>
                    <PriorityBadge priority={t.priority} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
