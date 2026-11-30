"use client";

import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, refreshSession, tokenStore } from "./api";
import type { Me } from "./types";

interface AuthState {
  user: Me | null;
  status: "loading" | "authenticated" | "anonymous";
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [status, setStatus] = useState<AuthState["status"]>("loading");
  const qc = useQueryClient();

  const loadMe = useCallback(async () => {
    const me = await api<Me>("/auth/me");
    setUser(me);
    setStatus("authenticated");
  }, []);

  useEffect(() => {
    tokenStore.onExpired(() => {
      tokenStore.set(null);
      setUser(null);
      setStatus("anonymous");
      qc.clear();
    });
    // A page reload loses the in-memory access token; the refresh cookie restores the session.
    refreshSession().then(async (ok) => {
      if (!ok) return setStatus("anonymous");
      try { await loadMe(); } catch { setStatus("anonymous"); }
    });
  }, [loadMe, qc]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<{ accessToken: string }>("/auth/login", { method: "POST", json: { email, password } });
    tokenStore.set(res.accessToken);
    await loadMe();
  }, [loadMe]);

  const logout = useCallback(async () => {
    try { await api("/auth/logout", { method: "POST", headers: { "x-requested-with": "ClientSphere" } }); } finally {
      tokenStore.set(null);
      setUser(null);
      setStatus("anonymous");
      qc.clear();
    }
  }, [qc]);

  const can = useCallback((p: string) => Boolean(user && (user.permissions.includes("*") || user.permissions.includes(p))), [user]);
  const value = useMemo(() => ({ user, status, login, logout, can }), [user, status, login, logout, can]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
