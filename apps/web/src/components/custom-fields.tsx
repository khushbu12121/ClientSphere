"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button, Card, Input, Select, errorMessage, useToast } from "@/components/ui";
import { api } from "@/lib/api";

interface Def { id: string; key: string; label: string; fieldType: "TEXT" | "NUMBER" | "DATE" | "BOOLEAN" | "SELECT"; options: string[]; isRequired: boolean }

export function CustomFieldsCard({ entityType, entityId, values, editable, onSaved }: { entityType: string; entityId: string; values?: Record<string, unknown>; editable: boolean; onSaved: () => void }) {
  const toast = useToast();
  const defs = useQuery({ queryKey: ["custom-fields", entityType], queryFn: () => api<{ data: Def[] }>(`/custom-fields?entityType=${entityType}`).then((r) => r.data) });
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    setDraft(Object.fromEntries(Object.entries(values ?? {}).map(([k, v]) => [k, v == null ? "" : String(v)])));
  }, [values]);
  const save = useMutation({
    mutationFn: () => {
      const out: Record<string, unknown> = {};
      for (const d of defs.data ?? []) {
        const raw = draft[d.key] ?? "";
        out[d.key] = raw === "" ? null : d.fieldType === "NUMBER" ? Number(raw) : d.fieldType === "BOOLEAN" ? raw === "true" : raw;
      }
      return api(`/custom-fields/values/${entityType}/${entityId}`, { method: "PUT", json: { values: out } });
    },
    onSuccess: () => { toast("success", "Custom fields saved"); onSaved(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  if (!defs.data?.length) return null;
  return (
    <Card title="Custom fields" actions={editable && <Button size="sm" variant="secondary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}>
      <div className="space-y-3">
        {defs.data.map((d) => {
          const v = draft[d.key] ?? "";
          const set = (x: string) => setDraft((p) => ({ ...p, [d.key]: x }));
          const label = `${d.label}${d.isRequired ? " (required)" : ""}`;
          return (
            <div key={d.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-slate-500">{label}</span>
              {!editable ? <span>{v || "—"}</span>
                : d.fieldType === "SELECT" ? <Select aria-label={label} className="w-40" value={v} onChange={(e) => set(e.target.value)}><option value="">—</option>{d.options.map((o) => <option key={o}>{o}</option>)}</Select>
                : d.fieldType === "BOOLEAN" ? <Select aria-label={label} className="w-40" value={v} onChange={(e) => set(e.target.value)}><option value="">—</option><option value="true">Yes</option><option value="false">No</option></Select>
                : <Input aria-label={label} className="w-40" type={d.fieldType === "NUMBER" ? "number" : d.fieldType === "DATE" ? "date" : "text"} value={v} onChange={(e) => set(e.target.value)} />}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
