"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton, errorMessage, useToast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime } from "@/lib/format";
import type { Integration } from "@/lib/types";

export default function IntegrationsPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const isAdmin = user?.role === "ADMIN";
  const q = useQuery({ queryKey: ["integrations"], queryFn: () => api<{ data: Integration[] }>("/integrations").then((r) => r.data) });
  const toggle = useMutation({
    mutationFn: (i: Integration) => api(`/integrations/${i.kind}`, { method: "PATCH", json: { status: i.status === "CONNECTED" ? "DISCONNECTED" : "CONNECTED" } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["integrations"] }); toast("success", "Integration updated"); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  return (
    <>
      <PageHeader title="Integrations" description="All integrations in this local build are sandboxes or mocks — nothing is really emailed, invited or called." />
      {q.isLoading && <div className="grid gap-4 md:grid-cols-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-36" />)}</div>}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      <div className="grid gap-4 md:grid-cols-2">
        {q.data?.map((i) => (
          <Card key={i.kind} title={i.label} actions={<Badge tone={i.status === "CONNECTED" ? "green" : "gray"}>{i.status === "CONNECTED" ? "Connected" : "Disconnected"}</Badge>}>
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Mode</dt><dd><Badge tone="amber">{i.isSandbox ? "Sandbox / mock" : "Live"}</Badge></dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Last success</dt><dd>{fmtDateTime(i.lastSuccessAt)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Last 24 h</dt><dd>{i.last24h.succeeded} ok · <span className={i.last24h.failed ? "text-red-600" : ""}>{i.last24h.failed} failed</span></dd></div>
              {i.lastError && <div className="rounded bg-red-50 px-2 py-1 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-200">Last error: {i.lastError}</div>}
            </dl>
            {isAdmin && <div className="mt-3 flex justify-end"><Button size="sm" variant="secondary" loading={toggle.isPending && toggle.variables?.kind === i.kind} onClick={() => toggle.mutate(i)}>{i.status === "CONNECTED" ? "Disconnect" : "Connect"}</Button></div>}
          </Card>
        ))}
      </div>
    </>
  );
}
