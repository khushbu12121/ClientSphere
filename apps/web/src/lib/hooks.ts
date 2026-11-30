"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { api } from "./api";
import type { Pipeline } from "./types";

export interface OrgUser { id: string; fullName: string; email: string; role: string; teamIds: string[] }

/** Colleagues in my organization (for owner / assignee pickers). */
export function useOrgUsers() {
  return useQuery({ queryKey: ["users"], queryFn: () => api<{ data: OrgUser[] }>("/users").then((r) => r.data), staleTime: 5 * 60_000 });
}

export function usePipelines(enabled = true) {
  return useQuery({ queryKey: ["pipelines"], queryFn: () => api<{ data: Pipeline[] }>("/pipelines").then((r) => r.data), staleTime: 5 * 60_000, enabled });
}

/** List state (page, sort, search, filters) lives in the URL so it survives reloads and can be shared. */
export function useUrlState<K extends string>(keys: readonly K[]) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const values = Object.fromEntries(keys.map((k) => [k, params.get(k) ?? undefined])) as Record<K, string | undefined>;
  const set = useCallback((patch: Partial<Record<K | "page", string | undefined>>, resetPage = true) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === "") next.delete(k);
      else next.set(k, String(v));
    }
    if (resetPage && !("page" in patch)) next.delete("page");
    router.replace(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
  }, [params, router, pathname]);
  return [values, set] as const;
}
