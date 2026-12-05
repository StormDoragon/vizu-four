"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { firstFailedStep, importRun, loadJobLog, type RunReplay } from "@/lib/replay";
import { ModuleNav } from "./ModuleNav";
import { ThemeToggle } from "./ThemeToggle";
import { ReplayFixPanel } from "./ReplayFixPanel";

const subscribe = () => () => {};
const localPage = () => ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const button = "rounded-md border border-bg-border px-3 py-2 text-sm text-ink hover:border-status-running disabled:opacity-40";
const field = "min-w-0 rounded-md border border-bg-border bg-bg-raised px-3 py-2 text-sm text-ink";
const panel = "min-w-0 rounded-lg border border-bg-border bg-bg-panel p-4";

export function RunReplayApp({ teamEnabled = false }: { teamEnabled?: boolean }) {
  const onLoopback = useSyncExternalStore(subscribe, localPage, () => false);
  const local = onLoopback && !teamEnabled;
  const password = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [url, setUrl] = useState("");
  const [replay, setReplay] = useState<RunReplay | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => controller.current?.abort(), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (controller.current) return;
    const current = new AbortController();
    controller.current = current;
    setBusy(true); setError(""); setReplay(null);
    try {
      const result = await importRun(url, local ? password.current?.value.trim() : "", current.signal);
      if (!current.signal.aborted) setReplay(result);
    } catch (err) {
      if (!current.signal.aborted) setError(err instanceof Error ? err.message : "Unable to import this run.");
    } finally {
      controller.current = null;
      if (!current.signal.aborted) setBusy(false);
    }
  }
  return <main className="mx-auto flex max-w-5xl flex-col gap-5 p-4 sm:p-8">
    <header className="flex flex-wrap items-center justify-between gap-3"><ModuleNav active="replay" teamEnabled={teamEnabled} /><ThemeToggle /></header>
    <div><h1 className="text-2xl font-bold text-ink">Replay a GitHub Actions run</h1>
      <p className="mt-1 text-sm text-ink-400">Inspect the recorded steps and jump to the first failure. Replay never executes workflow code.</p></div>
    <form onSubmit={submit} className={panel}>
      <label htmlFor="run-url" className="block text-sm font-medium text-ink">GitHub Actions run URL</label>
      <div className="mt-2 flex flex-wrap gap-2">
        <input id="run-url" type="url" required value={url} onChange={e => setUrl(e.target.value)}
          placeholder="https://github.com/owner/repo/actions/runs/123" className={field + " w-full flex-1 basis-64"} />
        <button className={button} disabled={busy}>{busy ? "Importing…" : "Import run"}</button>
      </div>
      {local ? <details className="mt-3 text-xs text-ink-400"><summary className="cursor-pointer">Private repository access</summary>
        <label htmlFor="replay-pat" className="mt-2 block">Fine-grained GitHub token with read access to Actions, Contents and Metadata</label>
        <input id="replay-pat" ref={password} type="password" autoComplete="off" spellCheck={false} className={field + " mt-1 w-full"} />
        <p className="mt-1">This tab sends the token directly to GitHub. Closing or reloading the page clears it.</p>
      </details> : <p className="mt-2 text-xs text-ink-400">Public runs are read directly from GitHub. Use localhost for private repositories.</p>}
      {error && <p role="alert" className="mt-2 text-sm text-status-failure">{error}</p>}
    </form>
    {replay && <Playback replay={replay} getToken={() => local ? password.current?.value.trim() || "" : ""} localWritesAllowed={local} />}
  </main>;
}

function Playback({ replay, getToken, localWritesAllowed }: { replay: RunReplay; getToken: () => string; localWritesAllowed: boolean }) {
  const firstFailure = firstFailedStep(replay.jobs);
  const [jobIndex, setJobIndex] = useState(firstFailure?.job ?? 0);
  const job = replay.jobs[jobIndex];
  const [stepIndex, setStepIndex] = useState(firstFailure?.step ?? 0);
  const [log, setLog] = useState("");
  const [logError, setLogError] = useState("");
  const [loadingLog, setLoadingLog] = useState(false);
  const logController = useRef<AbortController | null>(null);
  useEffect(() => () => logController.current?.abort(), []);
  function selectJob(index: number, step = 0) {
    logController.current?.abort(); logController.current = null;
    setJobIndex(index); setStepIndex(step); setLog(""); setLogError(""); setLoadingLog(false);
  }
  async function readLog() {
    if (!job || logController.current) return;
    const current = new AbortController();
    logController.current = current; setLoadingLog(true); setLogError("");
    try {
      const data = await loadJobLog(replay, job.id, getToken(), current.signal);
      if (!current.signal.aborted) setLog(data || "The recorded log is empty.");
    } catch (err) {
      if (!current.signal.aborted) setLogError((err instanceof Error ? err.message : "Unable to read this log.") + " Open the job on GitHub for the full log.");
    } finally {
      if (logController.current === current) { logController.current = null; setLoadingLog(false); }
    }
  }
  const context = job && replay.contexts.get(job.name);
  const needs = context && Object.fromEntries(context.needs.map(id => [
    id, replay.jobs.filter(other => replay.contexts.get(other.name)?.jobId === id).map(other => ({ job: other.name, result: other.conclusion })),
  ]));
  const selected = job?.steps[stepIndex];
  const runUrl = "https://github.com/" + replay.source.repository + "/actions/runs/" + replay.source.runId;
  return <section className="flex min-w-0 flex-col gap-4" aria-label="Recorded run">
    <div className={panel}><div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="break-words text-xl font-semibold text-ink">{replay.name}</h2>
      <a className="text-sm text-status-running underline" href={runUrl + "/attempts/" + replay.attempt}>Open attempt on GitHub</a>
    </div><p className="mt-1 break-words text-sm text-ink-400">{replay.source.repository} · Attempt {replay.attempt} · {replay.conclusion} · {replay.jobs.length} of {replay.totalJobs} jobs</p>
      {replay.totalJobs > replay.jobs.length && <p className="mt-1 text-xs text-ink-400">Showing the first 100 jobs in this attempt.</p>}
    </div>
    {job ? <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className={panel}><label htmlFor="recorded-job" className="text-sm font-medium text-ink">Recorded job</label>
        <select id="recorded-job" value={jobIndex} onChange={e => selectJob(Number(e.target.value))} className={field + " my-2 w-full"}>
          {replay.jobs.map((row, i) => <option key={row.id} value={i}>{row.name} · {row.conclusion || row.status}</option>)}
        </select>
        <ol className="max-h-96 overflow-auto">{job.steps.map((step, i) => <li key={step.number}>
          <button type="button" aria-current={i === stepIndex ? "step" : undefined} onClick={() => setStepIndex(i)}
            className={"w-full break-words rounded p-2 text-left text-sm " + (i === stepIndex ? "bg-status-running/10 text-ink" : "text-ink-400")}>
            {step.number}. {step.name} <span className="text-xs">({step.conclusion || step.status})</span>
          </button></li>)}</ol>
      </div>
      <div className={panel}>{selected ? <>
        <p className="text-xs text-ink-400">Step {stepIndex + 1} of {job.steps.length} · {selected.conclusion || selected.status}</p>
        <h3 className="my-2 break-words text-lg font-semibold text-ink">{selected.name}</h3>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={stepIndex === 0} onClick={() => setStepIndex(stepIndex - 1)}>Previous step</button>
          <button className={button} disabled={stepIndex + 1 >= job.steps.length} onClick={() => setStepIndex(stepIndex + 1)}>Next step</button>
          {firstFailure && <button className={button} onClick={() => selectJob(firstFailure.job, firstFailure.step)}>First failure</button>}
        </div></> : <p className="text-sm text-ink-400">GitHub recorded no steps for this job.</p>}
        {selected?.startedAt && <p className="mt-2 break-words text-xs text-ink-400">Started <time dateTime={selected.startedAt}>{selected.startedAt}</time>
          {selected.completedAt && <> · Ended <time dateTime={selected.completedAt}>{selected.completedAt}</time></>}</p>}
        <h3 className="mb-1 mt-5 font-semibold text-ink">Approximate context</h3>
        <p className="mb-2 text-xs text-ink-400">Job names are matched to the workflow at the run’s head commit. Secrets, outputs and the full event payload are unavailable.</p>
        <pre className="max-h-52 overflow-auto rounded bg-bg-raised p-2 text-xs text-ink-200">{JSON.stringify({
          github: { repository: replay.source.repository, run_id: replay.source.runId, run_attempt: String(replay.attempt), event_name: replay.event },
          head_sha: replay.sha, head_branch: replay.branch || null, workflow_job: context?.jobId ?? null,
          matrix: context?.matrix ?? null, recorded_needs: needs ?? null,
        }, null, 2)}</pre>
      </div>
    </div> : <p className={panel}>GitHub recorded no jobs for this attempt.</p>}
    {job && <div className={panel}><div className="flex flex-wrap items-center gap-3">
      <button className={button} onClick={readLog} disabled={loadingLog}>{loadingLog ? "Loading log…" : "Load job log"}</button>
      <a className="text-sm text-status-running underline" href={runUrl + "/job/" + job.id}>Open job on GitHub</a>
    </div>{logError && <p role="alert" className="mt-2 text-sm text-ink-400">{logError}</p>}
      {log && <><ReplayFixPanel key={job.id} replay={replay} jobId={job.id} log={log} localWritesAllowed={localWritesAllowed} getReadToken={getToken} />
        <pre className="mt-2 max-h-80 overflow-auto bg-bg-raised p-2 text-xs text-ink-200">{log}</pre></>}
    </div>}
    {replay.warning && <p className="text-sm text-ink-400">{replay.warning}</p>}
    {replay.workflow && <details className={panel}><summary className="cursor-pointer break-all text-sm font-medium text-ink">Workflow at {replay.sha.slice(0, 7)} · {replay.path}</summary>
      <pre className="mt-2 max-h-80 overflow-auto text-xs text-ink-200">{replay.workflow}</pre></details>}
  </section>;
}
