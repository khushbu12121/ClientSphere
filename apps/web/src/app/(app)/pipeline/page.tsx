"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { KanbanBoard, moveCard } from "@/components/kanban";
import { Button, ErrorState, Field, Input, Modal, PageHeader, Select, Skeleton, errorMessage, useToast } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { usePipelines } from "@/lib/hooks";
import type { Board, BoardCard } from "@/lib/types";

export default function PipelinePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const pipelines = usePipelines();
  const [pipelineId, setPipelineId] = useState<string>();
  const pid = pipelineId ?? pipelines.data?.find((p) => p.isDefault)?.id;
  const key = ["board", pid];
  const board = useQuery({ queryKey: key, enabled: !!pid, queryFn: () => api<{ data: Board }>(`/pipelines/${pid}/board?perStage=50`).then((r) => r.data) });
  const [lost, setLost] = useState<{ card: BoardCard; stageId: string } | null>(null);
  const [reason, setReason] = useState("");

  const move = useMutation({
    mutationFn: (v: { card: BoardCard; stageId: string; lostReason?: string }) =>
      api(`/opportunities/${v.card.id}/stage`, { method: "PATCH", json: { stageId: v.stageId, version: v.card.version, lostReason: v.lostReason } }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Board>(key);
      if (prev) qc.setQueryData(key, moveCard(prev, v.card.id, v.stageId));
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev); // roll back the optimistic move
      toast("error", e instanceof ApiError && e.body.code === "VERSION_CONFLICT" ? "Someone else just changed this deal — the board was refreshed." : errorMessage(e));
    },
    onSuccess: () => toast("success", "Deal moved"),
    onSettled: () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["dashboard"] }); },
  });

  const onMove = (card: BoardCard, stageId: string) => {
    const target = board.data?.columns.find((c) => c.stage.id === stageId)?.stage;
    if (target?.stageType === "LOST") { setReason(""); setLost({ card, stageId }); return; }
    move.mutate({ card, stageId });
  };

  return (
    <>
      <PageHeader title="Pipeline" description="Drag deals between stages, or use each card's “Move to” menu (keyboard friendly)."
        actions={pipelines.data && pipelines.data.length > 1 && (
          <Select aria-label="Pipeline" value={pid} onChange={(e) => setPipelineId(e.target.value)}>{pipelines.data.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        )} />
      {(pipelines.isLoading || board.isLoading) && <div className="flex gap-4">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-96 w-72" />)}</div>}
      {(pipelines.error || board.error) && <ErrorState error={pipelines.error ?? board.error} onRetry={() => board.refetch()} />}
      {board.data && <KanbanBoard board={board.data} canMove={can("opportunity:write")} onMove={onMove} />}
      <Modal open={!!lost} onClose={() => setLost(null)} title="Why was this deal lost?"
        footer={<><Button variant="secondary" onClick={() => setLost(null)}>Cancel</Button><Button variant="danger" disabled={reason.trim().length < 3} onClick={() => { move.mutate({ ...lost!, lostReason: reason.trim() }); setLost(null); }}>Mark as lost</Button></>}>
        <Field label="Lost reason" hint="Required — used in win/loss analytics." required>{(id, d) => <Input id={id} aria-describedby={d} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Chose a competitor" />}</Field>
      </Modal>
    </>
  );
}
