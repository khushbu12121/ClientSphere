"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, Mail, MessageSquare, Phone, RotateCcw } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, EmptyState, ErrorState, Field, Input, Select, TableSkeleton, Textarea, errorMessage, useToast } from "@/components/ui";
import { api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, titleCase } from "@/lib/format";
import type { Activity, ActivityType } from "@/lib/types";

type Parent = { leadId?: string; contactId?: string; companyId?: string; opportunityId?: string };
const icons: Record<ActivityType, typeof Phone> = { CALL: Phone, MEETING: Calendar, EMAIL: Mail, NOTE: MessageSquare, FOLLOW_UP: RotateCcw };

const schema = z.object({
  type: z.enum(["CALL", "MEETING", "EMAIL", "NOTE", "FOLLOW_UP"]),
  subject: z.string().trim().min(1, "Subject is required").max(200),
  body: z.string().max(10_000).optional(),
  durationMinutes: z.union([z.literal(""), z.coerce.number().int().min(0).max(1440)]).optional(),
});
type FormInput = z.input<typeof schema>;
type Values = z.output<typeof schema>;

export function ActivityTimeline({ parent }: { parent: Parent }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ["activities", parent];
  const q = useQuery({ queryKey: key, queryFn: () => api<Page<Activity>>(`/activities${qs({ ...parent, pageSize: 50 })}`) });
  const { register, handleSubmit, reset, formState: { errors } } = useForm<FormInput, unknown, Values>({ resolver: zodResolver(schema), defaultValues: { type: "NOTE" } });
  const create = useMutation({
    mutationFn: (v: Values) => api("/activities", { method: "POST", json: { ...parent, type: v.type, subject: v.subject, body: v.body || null, durationMinutes: v.durationMinutes === "" || v.durationMinutes == null ? null : v.durationMinutes } }),
    onSuccess: () => { reset({ type: "NOTE", subject: "", body: "" }); qc.invalidateQueries({ queryKey: ["activities"] }); toast("success", "Activity logged"); },
    onError: (e) => toast("error", errorMessage(e)),
  });

  return (
    <div className="space-y-4">
      {can("activity:write") && (
        <form onSubmit={handleSubmit((v) => create.mutate(v))} className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700" aria-label="Log an activity">
          <div className="grid gap-3 sm:grid-cols-[140px_1fr_110px]">
            <Field label="Type">{(id) => <Select id={id} {...register("type")}>{Object.keys(icons).map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select>}</Field>
            <Field label="Subject" error={errors.subject?.message} required>{(id, d) => <Input id={id} aria-describedby={d} invalid={!!errors.subject} {...register("subject")} />}</Field>
            <Field label="Minutes" error={errors.durationMinutes?.message}>{(id) => <Input id={id} type="number" min={0} {...register("durationMinutes")} />}</Field>
          </div>
          <Field label="Notes">{(id) => <Textarea id={id} rows={2} {...register("body")} />}</Field>
          <div className="flex justify-end"><Button type="submit" size="sm" loading={create.isPending}>Log activity</Button></div>
        </form>
      )}
      {q.isLoading && <TableSkeleton rows={3} />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && q.data.data.length === 0 && <EmptyState title="No activities yet" message="Calls, meetings, emails and notes will appear here." />}
      {q.data && q.data.data.length > 0 && (
        <ol className="relative space-y-4 border-l border-slate-200 pl-5 dark:border-slate-700" aria-label="Activity timeline">
          {q.data.data.map((a) => {
            const Icon = icons[a.type];
            return (
              <li key={a.id} className="relative">
                <span className="absolute -left-[29px] flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"><Icon className="h-3.5 w-3.5 text-slate-500" aria-hidden /></span>
                <p className="text-sm font-medium">{a.subject} <span className="sr-only">({titleCase(a.type)})</span></p>
                <p className="text-xs text-slate-500">{titleCase(a.type)} · {a.ownerName ?? "Automation"} · {fmtDateTime(a.occurredAt)}{a.durationMinutes ? ` · ${a.durationMinutes} min` : ""}</p>
                {a.body && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600 dark:text-slate-300">{a.body}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
