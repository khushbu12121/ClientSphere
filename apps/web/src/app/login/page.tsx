"use client";

import { LoginForm } from "@/components/login-form";

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 via-white to-slate-100 px-4 dark:from-slate-900 dark:via-slate-950 dark:to-slate-900">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-lg font-bold text-white">CS</div>
          <h1 className="text-2xl font-semibold">Sign in to ClientSphere</h1>
          <p className="mt-1 text-sm text-slate-500">Enterprise CRM · local demo</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <LoginForm />
        </div>
        <p className="mt-4 text-center text-xs text-slate-500">Demo accounts are listed in the README (password <code>Demo@12345</code>).</p>
      </div>
    </main>
  );
}
