"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, ErrorNote, Field, textLink } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import type { Me } from "@/lib/types";
import { tr } from "@/lib/i18n";

/** Only same-site paths are followed after signing in. */
const safeNext = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : "/");

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const params = useSearchParams();
  const cache = useQueryClient();
  const [error, setError] = useState<ApiError | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const joining = mode === "register";

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const found: Record<string, string> = {};
    if (joining && !f.name.trim()) found.name = tr("Enter your name.");
    if (!/^\S+@\S+\.\S+$/.test(f.email)) found.email = tr("Enter a complete email address.");
    if (joining ? f.password.length < 10 : !f.password) found.password = joining ? tr("Use at least 10 characters.") : tr("Enter your password.");
    setErrors(found);
    setError(null);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const me = await api<Me>(`/auth/${mode}`, { body: f });
      cache.clear();
      cache.setQueryData(["/auth/me", "/auth/me"], me);
      router.replace(safeNext(params.get("next")));
    } catch (err) {
      setError(err as ApiError);
      setErrors((err as ApiError).fields);
      setBusy(false);
    }
  }
  const other = `${joining ? "/login" : "/register"}${params.size ? `?${params}` : ""}`;
  return (
    <>
      <h1 className="mb-7 text-[34px] leading-10">{joining ? tr("Create your account") : tr("Sign in")}</h1>
      <form onSubmit={submit} noValidate className="space-y-4">
        {error && <ErrorNote error={error} />}
        {joining && <Field label={tr("Name")} error={errors.name}>{(p) => <input {...p} name="name" autoComplete="name" className="field" />}</Field>}
        <Field label={tr("Email")} error={errors.email}>{(p) => <input {...p} name="email" type="email" autoComplete="email" className="field" />}</Field>
        <Field label={tr("Password")} error={errors.password} hint={joining ? tr("At least 10 characters.") : undefined}>{(p) => <input {...p} name="password" type="password" autoComplete={joining ? "new-password" : "current-password"} className="field" />}</Field>
        <Button type="submit" variant="primary" busy={busy} className="h-11 w-full">{joining ? tr("Create account") : tr("Sign in")}</Button>
      </form>
      <p className="mt-6 text-muted">{joining ? tr("Already registered?") : tr("New here?")} <Link href={other} className={textLink}>{joining ? tr("Sign in") : tr("Create an account")}</Link></p>
    </>
  );
}
