"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, createSession } from "@/lib/apiClient";
import { deleteHistory, readHistory, rememberTeamSource, setMember, updateHistory } from "@/lib/team/historyClient";
import type { HistoryDetails } from "@/lib/team/historyTypes";
import { WorkflowForm, button, input, panel } from "./WorkflowForm";

const actions: Record<string, string> = {
  created: "saved the workflow", updated: "updated the snapshot", revoked: "removed access for",
  "shared-viewer": "granted viewer access to", "shared-editor": "granted editor access to",
};

function AccessPanel({ details, busy, onChange }: {
  details: HistoryDetails; busy: boolean;
  onChange: (email: string, role: "viewer" | "editor" | null) => Promise<void>;
}) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    await onChange(String(values.get("email") ?? "").trim(), values.get("role") === "editor" ? "editor" : "viewer");
  }
  return <section className={panel}>
    <h2 className="text-lg font-semibold">Manage access</h2>
    <p className="text-sm text-ink-400">Named viewers can read the saved YAML and breakpoints. Editors can also change the snapshot and start their own simulation.</p>
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <label className="min-w-0 flex-1 space-y-1"><span className="text-sm">Sign-in email</span>
        <input name="email" type="email" required className={input} maxLength={254} autoComplete="off" /></label>
      <label className="space-y-1"><span className="text-sm">Access level</span>
        <select className={input} name="role" defaultValue="viewer"><option value="viewer">Viewer</option><option value="editor">Editor</option></select></label>
      <button disabled={busy} className={button}>Set access</button>
    </form>
    <ul className="divide-y divide-bg-border">
      <li className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span className="break-all">{details.item.owner}</span><span>Owner</span></li>
      {details.members?.map(m => <li key={m.email} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <span className="break-all">{m.email} · {m.role}</span>
        <button className={button} aria-label={"Remove access for " + m.email} disabled={busy} onClick={() => onChange(m.email, null)}>Remove access</button>
      </li>)}
    </ul>
  </section>;
}

export function HistoryDetail({id}: {id: string}) {
  const router = useRouter();
  const [details, setDetails] = useState<HistoryDetails>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    readHistory(id).then(result => { if (active) setDetails(result); })
      .catch((err: Error) => { if (active) {setDetails(undefined); setError(err.message);} });
    return () => { active = false; };
  }, [id, reload]);

  async function mutation(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); }
    catch (err) {
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) setDetails(undefined);
      setError((err as Error).message);
    } finally { setBusy(false); }
  }

  const item = details?.item;
  const canEdit = item?.role === "owner" || item?.role === "editor";
  return <article className="space-y-5">
    <Link className="text-status-running" href="/history">← Team history</Link>
    {error && <p role="alert" className="text-status-failure">{error} <button className="underline" onClick={() => {
      setError(""); setEditing(false); setReload(n => n + 1);
    }}>Reload snapshot</button></p>}
    {notice && <p role="status" className="text-status-success">{notice}</p>}
    {!details || !item ? (!error && <p role="status">Loading snapshot…</p>) : <>
      <header className="space-y-2"><h1 className="break-words text-3xl font-semibold">{item.title}</h1>
        <p className="break-all text-sm text-ink-400">Owned by {item.owner} · Your access: {item.role}</p>
        <p className="text-sm text-ink-400">{item.jobCount} {item.jobCount === 1 ? "job" : "jobs"} · {(details.breakpoints ?? []).length} saved breakpoints · Updated <time dateTime={item.updatedAt}>{item.updatedAt.replace("T", " ").slice(0, 16)} UTC</time></p>
      </header>
      {canEdit && <div className="flex flex-wrap gap-2">
        <button disabled={busy || editing} className={button} onClick={() => mutation(async () => {
          // Recheck access and use the latest saved version when the operator starts a session.
          const saved = await readHistory(id);
          if (saved.item.role === "viewer" || saved.workflowYaml === undefined) {
            setDetails(saved); setNotice("Your current access is read-only."); return;
          }
          const {session} = await createSession(saved.workflowYaml, {breakpoints: saved.breakpoints ?? []});
          rememberTeamSource(session.id, saved.workflowYaml);
          router.push("/debug/" + encodeURIComponent(session.id) + "?history=" + encodeURIComponent(id));
        })}>Start personal simulation</button>
        <button className={button} disabled={busy} onClick={() => setEditing(!editing)}>{editing ? "Cancel editing" : "Edit snapshot"}</button>
      </div>}
      {editing && canEdit ? <WorkflowForm key={item.version} initialTitle={item.title} initialYaml={details.workflowYaml}
        breakpoints={details.breakpoints} submitLabel="Save changes" onSave={async (title, yaml, breakpoints) => {
          try {
            await updateHistory(id, item.version, title, yaml, breakpoints);
            setDetails(await readHistory(id)); setEditing(false); setNotice("Snapshot updated.");
          } catch (err) {
            if (err instanceof ApiError && [401,403,404].includes(err.status)) {setDetails(undefined); setError(err.message);}
            if (err instanceof ApiError && err.status === 409) setError("Another editor changed this snapshot. Copy your edits before reloading.");
            throw err;
          }
        }} /> : <section className={panel}>
        <h2 className="text-lg font-semibold">Saved source</h2>
        <pre tabIndex={0} aria-label="Workflow YAML" className="max-h-96 max-w-full overflow-auto rounded-lg bg-bg p-4 font-mono text-sm">{details.workflowYaml}</pre>
        {(details.breakpoints ?? []).length > 0 && <details><summary className="cursor-pointer text-sm">Saved breakpoints</summary>
          <ul className="mt-2 list-inside list-disc break-all font-mono text-xs">{details.breakpoints.map(bp => <li key={bp}>{bp}</li>)}</ul></details>}
      </section>}
      {item.role === "owner" && <>
        <AccessPanel details={details} busy={busy} onChange={(email, role) => mutation(async () => {
          await setMember(id, email, role); setDetails(await readHistory(id));
          setNotice(role ? "Access updated for " + email + "." : "Access removed for " + email + ".");
        })} />
        <section className={panel}><h2 className="text-lg font-semibold">Activity</h2>
          <ul className="divide-y divide-bg-border">{details.audit?.map((e, index) =>
            <li key={index} className="space-y-1 py-2 text-sm">
              <p className="break-words">{e.actor} {actions[e.action] ?? e.action}{e.subject ? " " + e.subject : ""}</p>
              <time className="text-xs text-ink-400" dateTime={e.at}>{e.at.replace("T", " ").slice(0, 19)} UTC</time>
            </li>)}</ul>
        </section>
        {confirmDelete ? <div className={panel}><p>Delete this saved workflow and its sharing history for everyone?</p>
          <div className="flex flex-wrap gap-2"><button disabled={busy} className={button} onClick={() => mutation(async () => {
            await deleteHistory(id); router.replace("/history");
          })}>Confirm deletion</button><button disabled={busy} className={button} onClick={() => setConfirmDelete(false)}>Keep workflow</button></div>
        </div> : <button className="text-sm text-status-failure underline" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete snapshot</button>}
      </>}
    </>}
  </article>;
}
