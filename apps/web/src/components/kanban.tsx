"use client";

import Link from "next/link";
import { useState, type DragEvent } from "react";
import { Select } from "@/components/ui";
import { cn, fmtCompactMoney, fmtDate, fmtMoney } from "@/lib/format";
import type { Board, BoardCard } from "@/lib/types";

/** Pure board update used for optimistic UI (unit tested). Returns a new board; never mutates. */
export function moveCard(board: Board, cardId: string, toStageId: string): Board {
  const from = board.columns.find((c) => c.cards.some((x) => x.id === cardId));
  const to = board.columns.find((c) => c.stage.id === toStageId);
  if (!from || !to || from === to) return board;
  const card = from.cards.find((x) => x.id === cardId)!;
  const amt = card.amount ?? 0;
  return {
    ...board,
    columns: board.columns.map((col) => {
      if (col === from) return { ...col, count: col.count - 1, totalAmount: col.totalAmount == null ? undefined : col.totalAmount - amt, cards: col.cards.filter((x) => x.id !== cardId) };
      if (col === to) return { ...col, count: col.count + 1, totalAmount: col.totalAmount == null ? undefined : col.totalAmount + amt, cards: [{ ...card, stageId: toStageId }, ...col.cards] };
      return col;
    }),
  };
}

export function KanbanBoard({ board, canMove, onMove }: { board: Board; canMove: boolean; onMove: (card: BoardCard, toStageId: string) => void }) {
  const [over, setOver] = useState<string | null>(null);
  const onDrop = (e: DragEvent, stageId: string) => {
    e.preventDefault();
    setOver(null);
    const id = e.dataTransfer.getData("text/plain");
    const card = board.columns.flatMap((c) => c.cards).find((c) => c.id === id);
    if (card && card.stageId !== stageId) onMove(card, stageId);
  };
  return (
    <div className="flex gap-4 overflow-x-auto pb-4" role="list" aria-label={`${board.pipeline.name} board`}>
      {board.columns.map((col) => (
        <section key={col.stage.id} role="listitem" aria-labelledby={`col-${col.stage.id}`}
          onDragOver={(e) => { if (canMove) { e.preventDefault(); setOver(col.stage.id); } }} onDragLeave={() => setOver(null)} onDrop={(e) => onDrop(e, col.stage.id)}
          className={cn("flex w-72 shrink-0 flex-col rounded-xl border bg-slate-100/70 dark:bg-slate-900/60", over === col.stage.id ? "border-brand-500 ring-2 ring-brand-500/30" : "border-slate-200 dark:border-slate-800")}>
          <header className="flex items-center justify-between px-3 py-2.5">
            <h2 id={`col-${col.stage.id}`} className="text-sm font-semibold">{col.stage.name} <span className="ml-1 text-xs font-normal text-slate-500">{col.count}</span></h2>
            {col.totalAmount != null && <span className="text-xs font-medium text-slate-500">{fmtCompactMoney(col.totalAmount)}</span>}
          </header>
          <ul className="flex min-h-[120px] flex-1 flex-col gap-2 px-2 pb-2" aria-label={`Deals in ${col.stage.name}`}>
            {col.cards.length === 0 && <li className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-400 dark:border-slate-700">No deals</li>}
            {col.cards.map((card) => (
              <li key={card.id} draggable={canMove} onDragStart={(e) => e.dataTransfer.setData("text/plain", card.id)}
                className={cn("rounded-lg border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-800", canMove && "cursor-grab active:cursor-grabbing")}>
                <Link href={`/opportunities/${card.id}`} className="block text-sm font-medium hover:underline">{card.name}</Link>
                <p className="mt-0.5 text-xs text-slate-500">{card.companyName ?? "No company"} · {card.ownerName ?? "—"}</p>
                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className="font-semibold">{card.amount != null ? fmtMoney(card.amount) : "—"}</span>
                  <span className="text-slate-500">{card.probability}% · {fmtDate(card.expectedCloseDate)}</span>
                </div>
                {canMove && (
                  <Select aria-label={`Move ${card.name} to stage`} className="mt-2 py-1 text-xs" value={card.stageId} onChange={(e) => onMove(card, e.target.value)}>
                    {board.columns.map((c) => <option key={c.stage.id} value={c.stage.id}>{c.stage.id === card.stageId ? `In: ${c.stage.name}` : `Move to ${c.stage.name}`}</option>)}
                  </Select>
                )}
              </li>
            ))}
            {col.count > col.cards.length && <li className="text-center text-xs text-slate-500">+{col.count - col.cards.length} more</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}
