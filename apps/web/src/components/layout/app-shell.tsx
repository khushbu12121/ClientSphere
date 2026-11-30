"use client";

import {
  BarChart3, Building2, CheckSquare, ClipboardList, KanbanSquare, LogOut, Menu, Moon, Plug, ShieldCheck, Sun, Upload, Users, Workflow, X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { cn, titleCase } from "@/lib/format";

interface NavItem { href: string; label: string; icon: typeof Users; show: (can: (p: string) => boolean, role: string) => boolean }
const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: BarChart3, show: () => true },
  { href: "/leads", label: "Leads", icon: ClipboardList, show: (can) => can("lead:read") },
  { href: "/contacts", label: "Contacts", icon: Users, show: (can) => can("contact:read") },
  { href: "/companies", label: "Companies", icon: Building2, show: (can) => can("company:read") },
  { href: "/pipeline", label: "Pipeline", icon: KanbanSquare, show: (can) => can("opportunity:read") },
  { href: "/tasks", label: "Tasks", icon: CheckSquare, show: (can) => can("task:read") },
  { href: "/imports", label: "Imports", icon: Upload, show: (can) => can("lead:import") },
  { href: "/automation", label: "Automation", icon: Workflow, show: (can) => can("workflow:read") },
  { href: "/integrations", label: "Integrations", icon: Plug, show: () => true },
  { href: "/admin/audit", label: "Audit log", icon: ShieldCheck, show: (_c, role) => role === "ADMIN" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, status, can, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => { setDark(document.documentElement.classList.contains("dark")); }, []);
  useEffect(() => { if (status === "anonymous") router.replace(`/login?next=${encodeURIComponent(pathname)}`); }, [status, router, pathname]);
  useEffect(() => { setMobileOpen(false); }, [pathname]);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("cs-theme", next ? "dark" : "light"); } catch { /* storage may be blocked */ }
  };

  if (status !== "authenticated" || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status" aria-label="Loading your workspace">
        <div className="w-64 space-y-3"><Skeleton className="h-6 w-40" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-3/4" /></div>
      </div>
    );
  }

  const items = NAV.filter((n) => n.show(can, user.role));
  const nav = (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-1 px-3">
      {items.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined}
            className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-brand-500",
              active ? "bg-brand-50 text-brand-700 dark:bg-brand-600/20 dark:text-brand-100" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>
            <Icon className="h-4 w-4" aria-hidden />{label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      {/* Sidebar (desktop) */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white py-4 dark:border-slate-800 dark:bg-slate-900 lg:flex">
        <Brand />
        {nav}
      </aside>
      {/* Sidebar (mobile drawer) */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col bg-white py-4 dark:bg-slate-900">
            <div className="flex items-center justify-between pr-3"><Brand /><button onClick={() => setMobileOpen(false)} aria-label="Close navigation" className="rounded p-1"><X className="h-5 w-5" /></button></div>
            {nav}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
          <button className="rounded p-1.5 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu className="h-5 w-5" /></button>
          <div className="flex-1" />
          <button onClick={toggleTheme} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:bg-slate-800" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <div className="hidden text-right sm:block">
            <p className="text-sm font-medium leading-tight">{user.fullName}</p>
            <p className="text-xs text-slate-500">{titleCase(user.role)}</p>
          </div>
          <div aria-hidden className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">
            {user.fullName.split(" ").map((p) => p[0]).slice(0, 2).join("")}
          </div>
          <button onClick={() => logout().then(() => router.replace("/login"))} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:bg-slate-800" aria-label="Sign out">
            <LogOut className="h-4 w-4" />
          </button>
        </header>
        <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}

function Brand() {
  return (
    <Link href="/dashboard" className="mb-6 flex items-center gap-2 px-6">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">CS</span>
      <span className="font-semibold">ClientSphere</span>
    </Link>
  );
}
