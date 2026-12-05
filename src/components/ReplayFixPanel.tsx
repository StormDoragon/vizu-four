"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { CACHE_MIGRATION, CACHE_V4_SHA, proposeCacheFix } from "@/lib/replayFix";
import { draftEligible, DraftHandoff, openCacheDraft } from "@/lib/replayDraft";
import type { RunReplay } from "@/lib/replay";

const button = "rounded-md border border-bg-border px-3 py-2 text-sm text-ink hover:border-status-running disabled:opacity-40";
export function ReplayFixPanel({ replay, jobId, log, localWritesAllowed, getReadToken }: {
  replay: RunReplay; jobId: number; log: string; localWritesAllowed: boolean; getReadToken: () => string;
}) {
  const fix = useMemo(() => proposeCacheFix(replay, jobId, log), [replay, jobId, log]);
  const password = useRef<HTMLInputElement>(null);
  const guard = useRef(false);
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [handoff, setHandoff] = useState(""), [result, setResult] = useState("");
  if (!fix) return null;
  function download(diff: string) {
    const href = URL.createObjectURL(new Blob([diff], { type: "text/x-diff;charset=utf-8" }));
    const a = document.createElement("a"); a.href = href; a.download = "vizu-cache-" + replay.source.runId + ".patch";
    a.click(); window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (guard.current || !localWritesAllowed || !confirmed || !password.current || result || handoff) return;
    const token = password.current.value.trim();
    password.current.value = "";
    if (!token || token === getReadToken()) { setError("Use a separate token for this reviewed write."); return; }
    guard.current = true; setBusy(true); setError(""); setConfirmed(false);
    try { setResult(await openCacheDraft(replay, jobId, log, token, new AbortController().signal)); }
    catch (err) {
      setError(err instanceof Error ? err.message : "GitHub could not confirm the draft.");
      if (err instanceof DraftHandoff) setHandoff(err.compareUrl);
    } finally { guard.current = false; setBusy(false); }
  }
  return <section className="my-4 space-y-3 rounded-md border border-bg-border p-3" aria-label="Proposed cache migration">
    <h3 className="font-semibold text-ink">Fix the retired cache action</h3>
    <p className="text-sm text-ink-300">GitHub reported that it blocked {fix.oldRef}. The workflow calls it on line {fix.line}. The proposed edit pins the official cache v4.3.0 release, which supports the replacement cache service.</p>
    <p className="text-xs text-ink-400">High confidence in the blocked reference. Other failures may remain. Self-hosted runners need version 2.231.0 or later and Node 20 action support. <a className="underline" href={CACHE_MIGRATION}>Migration guide</a> · <a className="underline" href={"https://github.com/actions/cache/commit/" + CACHE_V4_SHA}>Pinned release</a></p>
    <p className="break-all text-xs text-ink-400">Review against commit {replay.sha}.</p>
    <pre className="max-h-64 overflow-auto rounded bg-bg-raised p-2 text-xs text-ink-200">{fix.diff}</pre>
    <button type="button" className={button} onClick={() => download(fix.diff)}>Download patch</button>
    {localWritesAllowed && draftEligible(replay) && <details><summary className="cursor-pointer text-sm font-medium text-ink">Open a draft pull request</summary>
      <form onSubmit={submit} className="mt-3 space-y-2">
        <p className="text-xs text-ink-400">Vizu will create a new branch in {replay.source.repository} and a draft targeting {replay.branch}. It checks the branch tip and source file against this run first. GitHub may start the repository’s configured workflows when the branch or draft opens.</p>
        <label className="block text-sm text-ink">Separate fine-grained write token
          <input ref={password} type="password" required autoComplete="off" spellCheck={false} disabled={busy || !!result || !!handoff}
            className="mt-1 block w-full rounded border border-bg-border bg-bg-raised p-2" /></label>
        <p className="text-xs text-ink-400">Scope the token to this repository with Contents, Workflows and Pull requests write access. The tab clears the field when you submit.</p>
        <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" checked={confirmed} disabled={busy || !!result || !!handoff}
          onChange={event => setConfirmed(event.target.checked)} /> I reviewed the diff and authorize creating this branch and draft PR.</label>
        <button className={button} disabled={!confirmed || busy || !!result || !!handoff}>{busy ? "Opening draft…" : "Create reviewed draft PR"}</button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-status-failure">{error}</p>}
      {handoff && <a className="text-sm underline" href={handoff}>Inspect the branch on GitHub</a>}
      {result && <a className="text-sm underline" href={result}>View draft pull request</a>}
    </details>}
  </section>;
}
