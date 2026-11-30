"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Field, Input } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const schema = z.object({
  email: z.string().trim().min(1, "Email is required").email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});
type Values = z.infer<typeof schema>;

export function LoginForm({ onSuccess }: { onSuccess?: () => void }) {
  const { login } = useAuth();
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) });

  const onSubmit = handleSubmit(async (v) => {
    setServerError(null);
    try {
      await login(v.email, v.password);
      if (onSuccess) onSuccess();
      else router.replace("/dashboard");
    } catch (e) {
      if (e instanceof ApiError && e.body.code === "ACCOUNT_LOCKED") setServerError("Too many failed attempts. This account is locked for 15 minutes.");
      else if (e instanceof ApiError && e.status === 429) setServerError("Too many attempts. Please wait a few minutes.");
      else if (e instanceof ApiError && e.status === 401) setServerError("Email or password is incorrect.");
      else setServerError("Could not reach the server. Is the API running?");
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4" aria-label="Sign in">
      {serverError && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-200">{serverError}</div>}
      <Field label="Email" error={errors.email?.message} required>
        {(id, d) => <Input id={id} type="email" autoComplete="username" aria-describedby={d} invalid={!!errors.email} {...register("email")} />}
      </Field>
      <Field label="Password" error={errors.password?.message} required>
        {(id, d) => <Input id={id} type="password" autoComplete="current-password" aria-describedby={d} invalid={!!errors.password} {...register("password")} />}
      </Field>
      <Button type="submit" className="w-full" loading={isSubmitting}>Sign in</Button>
    </form>
  );
}
