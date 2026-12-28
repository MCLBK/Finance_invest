"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AlertDialog } from "@/components/alert-dialog";
import { DataTable } from "@/components/data-table";
import { useSession } from "@/components/session";
import { Button, Empty, ErrorNote, Field, Load, Note, PageHeader, Section, Tabs, Tag, useParam, useToast } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { ago, day } from "@/lib/format";
import type { EconomyMeta, Facets, Status } from "@/lib/types";

const TABS = [{ id: "profile", label: "Profile and interests" }, { id: "alerts", label: "Alerts" }, { id: "security", label: "Security" }, { id: "sources", label: "Data sources" }];

export default function SettingsPage() {
  const [tab, setTab] = useParam("tab", "profile");
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs label="Settings" tabs={TABS} value={tab} onChange={(t) => setTab(t)} />
      {tab === "alerts" ? <Alerts /> : tab === "security" ? <Security /> : tab === "sources" ? <Sources /> : <Profile />}
    </>
  );
}

function Checks({ legend, options, value, onChange }: { legend: string; options: [string, string][]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 font-medium">{legend}</legend>
      <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {options.map(([k, l]) => <label key={k} className="flex cursor-pointer items-center gap-2.5 py-0.5"><input type="checkbox" className="accent-(--accent)" checked={value.includes(k)} onChange={() => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])} />{l}</label>)}
      </div>
    </fieldset>
  );
}

function Profile() {
  const { me } = useSession();
  const cache = useQueryClient();
  const toast = useToast();
  const meta = useApi<EconomyMeta>("/economy/meta");
  const facets = useApi<Facets>("/companies/facets");
  const [name, setName] = useState(me.name);
  const [pref, setPref] = useState({ countries: me.preferences.countries ?? [], sectors: me.preferences.sectors ?? [], topics: me.preferences.topics ?? [] });
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError(new Error("Enter your name."));
    setBusy(true);
    setError(null);
    try {
      await api("/auth/me", { method: "PATCH", body: { name: name.trim(), preferences: pref } });
      for (const key of ["/auth/me", "/overview"]) cache.invalidateQueries({ queryKey: [key] });
      toast("Settings saved");
    } catch (err) { setError(err as Error); }
    setBusy(false);
  };
  return (
    <form onSubmit={save} className="max-w-4xl space-y-8">
      {error && <ErrorNote error={error} />}
      <div className="grid max-w-xl gap-4 sm:grid-cols-2">
        <Field label="Name">{(p) => <input {...p} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className="field" />}</Field>
        <Field label="Email" hint="Used to sign in and receive invitations.">{(p) => <input {...p} value={me.email} readOnly className="field text-muted" />}</Field>
      </div>
      <p className="max-w-2xl text-muted">Topics put matching announcements first on your overview. Countries and sectors are offered to the assistant as context. To be notified, create an alert.</p>
      <Checks legend="Topics" options={Object.entries(meta.data?.topics ?? {})} value={pref.topics} onChange={(topics) => setPref({ ...pref, topics })} />
      <Checks legend="Countries" options={Object.entries(meta.data?.areas ?? {})} value={pref.countries} onChange={(countries) => setPref({ ...pref, countries })} />
      <Checks legend="Sectors" options={(facets.data?.sectors ?? []).map((s) => [s.value, s.value])} value={pref.sectors} onChange={(sectors) => setPref({ ...pref, sectors })} />
      <Button type="submit" variant="primary" busy={busy}>Save changes</Button>
    </form>
  );
}

type Alert = { id: string; kind: string; label: string; active: boolean; created_at: string };

function Alerts() {
  const q = useApi<Alert[]>("/alerts");
  const cache = useQueryClient();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const act = async (path: string, method: string, done: string) => {
    try { await api(path, { method }); await cache.invalidateQueries({ queryKey: ["/alerts"] }); toast(done); }
    catch (e) { toast((e as Error).message, "error"); }
  };
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><p className="max-w-xl text-muted">Alerts are checked after each data refresh and appear in your notifications. No email is sent.</p><Button variant="primary" onClick={() => setCreating(true)}>New alert</Button></div>
      <Load q={q}>{(rows) => (
        <DataTable caption="Alerts" rows={rows} rowKey={(a) => a.id} empty={<Empty title="You have no alert">Follow a company&apos;s filings, a price, an economic indicator or official announcements.</Empty>} columns={[
          { id: "label", label: "Alert", cell: (a) => <span className={a.active ? "font-medium" : "text-muted"}>{a.label}</span> },
          { id: "created", label: "Created", hide: "sm", cell: (a) => day(a.created_at) },
          { id: "state", label: "State", hide: "sm", cell: (a) => (a.active ? "Active" : "Paused") },
          { id: "actions", label: "Actions", align: "right", cell: (a) => <span className="inline-flex gap-2"><Button size="sm" onClick={() => act(`/alerts/${a.id}?active=${!a.active}`, "PATCH", a.active ? "Alert paused" : "Alert resumed")}>{a.active ? "Pause" : "Resume"}</Button><Button size="sm" variant="danger" aria-label={`Delete ${a.label}`} onClick={() => act(`/alerts/${a.id}`, "DELETE", "Alert deleted")}>Delete</Button></span> },
        ]} />
      )}</Load>
      {creating && <AlertDialog onClose={() => setCreating(false)} />}
    </>
  );
}

type SessionRow = { id: string; user_agent: string; created_at: string; current: boolean };
/** Shortens a user agent to what a person recognises. */
function device(ua: string) {
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Unknown browser";
  const system = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "unknown system";
  return `${browser} on ${system}`;
}

function Security() {
  const sessions = useApi<SessionRow[]>("/auth/sessions");
  const cache = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ current: "", next: "", again: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!f.current) found.current = "Enter your current password.";
    if (f.next.length < 10) found.next = "Use at least 10 characters.";
    if (f.next !== f.again) found.again = "The two passwords are different.";
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await api("/auth/password", { body: { current: f.current, new: f.next } });
      setF({ current: "", next: "", again: "" });
      cache.invalidateQueries({ queryKey: ["/auth/sessions"] });
      toast("Password changed. Other sessions were signed out.");
    } catch (err) { setErrors({ current: (err as ApiError).message }); }
    setBusy(false);
  };
  const revoke = async (id: string) => {
    try { await api(`/auth/sessions/${id}`, { method: "DELETE" }); cache.invalidateQueries({ queryKey: ["/auth/sessions"] }); toast("Session signed out"); }
    catch (e) { toast((e as Error).message, "error"); }
  };
  const input = (key: keyof typeof f, label: string, autoComplete: string, hint?: string) => (
    <Field label={label} error={errors[key]} hint={hint}>{(p) => <input {...p} type="password" autoComplete={autoComplete} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} className="field" />}</Field>
  );
  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <Section title="Change password">
        <form onSubmit={submit} className="space-y-4">{input("current", "Current password", "current-password")}{input("next", "New password", "new-password", "At least 10 characters")}{input("again", "Repeat new password", "new-password")}<Button type="submit" variant="primary" busy={busy}>Change password</Button></form>
      </Section>
      <Section title="Active sessions">
        <Load q={sessions}>{(rows) => (
          <ul className="divide-y divide-line">{rows.map((s) => <li key={s.id} className="flex items-center justify-between gap-4 py-3"><span>{device(s.user_agent)}<span className="block text-[13px] text-muted">Signed in {ago(s.created_at)}</span></span>{s.current ? <Tag>This session</Tag> : <Button size="sm" onClick={() => revoke(s.id)}>Sign out</Button>}</li>)}</ul>
        )}</Load>
      </Section>
    </div>
  );
}

function Sources() {
  const q = useApi<Status>("/status");
  return (
    <Load q={q} rows={10}>{(d) => (
      <div className="space-y-8">
        <DataTable caption="Data sources" rows={d.sources} rowKey={(s) => s.key} columns={[
          { id: "name", label: "Source", cell: (s) => <span className="font-medium">{s.name}<span className="block text-[13px] font-normal text-muted">{s.provides}</span></span> },
          { id: "state", label: "State", cell: (s) => (s.needs ? <><Tag tone="warn">Not connected</Tag><span className="mt-1 block text-[13px] text-muted">Needs {s.needs}</span></> : s.ok === null ? "Waiting for first sync" : s.ok ? "Working" : <Tag tone="down">Last update failed</Tag>) },
          { id: "message", label: "Last result", hide: "md", cell: (s) => <span className="text-muted">{s.message || "–"}</span> },
          { id: "at", label: "Last success", align: "right", hide: "sm", cell: (s) => (s.succeeded_at ? ago(s.succeeded_at) : "–") },
        ]} />
        <Section title="Artificial intelligence">
          <p className="max-w-2xl">{d.ai_model ? `Connected to ${d.ai_model}. Questions, and the evidence needed to answer them, are sent to Anthropic.` : "No model is connected. Research and the assistant use fixed rules over stored data. Adding ANTHROPIC_API_KEY on the server enables written analysis."}</p>
        </Section>
        {d.demo_mode && <Note tone="warn">Demo mode is on. Three fictional companies with simulated figures are available and always labelled. Real companies never receive simulated data.</Note>}
        <p className="text-[13px] text-muted">Keys are set in the server configuration by an administrator and are never sent to the browser.</p>
      </div>
    )}</Load>
  );
}
