"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, type FormEvent } from "react";
import { saveHistory, teamSource } from "@/lib/team/historyClient";
import { getSession } from "@/lib/apiClient";

export const button = "rounded-md border border-bg-border bg-bg-raised px-3 py-2 text-sm font-medium text-ink hover:border-status-running disabled:opacity-50";
export const input = "w-full rounded-md border border-bg-border bg-bg p-2 text-ink";
export const panel = "space-y-4 rounded-xl border border-bg-border bg-bg-panel p-5";

export function WorkflowForm({ initialTitle = "", initialYaml = "", breakpoints = [], submitLabel, onSave }: {
  initialTitle?: string; initialYaml?: string; breakpoints?: string[]; submitLabel: string;
  onSave: (title: string, yaml: string, breakpoints: string[]) => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const title = String(values.get("title") ?? "").trim();
    const yaml = String(values.get("yaml") ?? "");
    if (!title || !yaml.trim()) { setError("Enter a title and workflow YAML."); return; }
    setError(""); setBusy(true);
    try { await onSave(title, yaml, values.getAll("breakpoint").map(String)); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className={panel}>
    <label className="block space-y-1"><span>Workflow title</span>
      <input className={input} name="title" defaultValue={initialTitle} required maxLength={100} autoComplete="off" /></label>
    <label className="block space-y-1"><span>Workflow YAML</span>
      <textarea className={input + " font-mono text-sm"} rows={14} name="yaml" required defaultValue={initialYaml}
        spellCheck={false} placeholder="Paste the workflow source here" /></label>
    {breakpoints.length > 0 && <fieldset className="space-y-2"><legend className="mb-1">Breakpoints to keep</legend>
      {breakpoints.map(bp => <label key={bp} className="flex items-baseline gap-2 break-all text-sm">
        <input name="breakpoint" value={bp} type="checkbox" defaultChecked />{bp}</label>)}
    </fieldset>}
    <p className="text-sm text-ink-400">A snapshot saves the source and selected breakpoints. Anyone granted access can read every literal value in the YAML. Remove embedded credentials before saving.</p>
    {error && <p role="alert" className="text-status-failure">{error}</p>}
    <button className={button} disabled={busy} type="submit">{busy ? "Saving…" : submitLabel}</button>
  </form>;
}

export function NewSavedWorkflow({sessionId}: {sessionId?: string}) {
  const router = useRouter();
  const [draft, setDraft] = useState<{ title: string; yaml: string; breakpoints: string[] }>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    getSession(sessionId).then(({ session }) => {
      if (active) setDraft({ title: session.workflow.name ?? "", yaml: teamSource(sessionId) ?? "", breakpoints: session.breakpoints });
    }).catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [sessionId]);
  return <section className="space-y-4">
    <Link className="text-status-running" href="/history">← Team history</Link>
    <h1 className="text-3xl font-semibold">Save a workflow</h1>
    {draft && !draft.yaml && <p role="status">Paste the source for this session. Its original YAML is no longer available in this tab.</p>}
    {error ? <p role="alert">{error} <Link className="text-status-running" href="/history/new">Start a new snapshot</Link></p> :
    sessionId && !draft ? <p role="status">Loading session…</p> :
    <WorkflowForm initialTitle={draft?.title} initialYaml={draft?.yaml} breakpoints={draft?.breakpoints} submitLabel="Save to history" onSave={async (title, yaml, breakpoints) => {
      const {item} = await saveHistory(title, yaml, breakpoints);
      router.push("/history/" + encodeURIComponent(item.id));
    }} />}
  </section>;
}
