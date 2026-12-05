"use client";

import { useRef, useState } from "react";
import { ModuleNav } from "./ModuleNav";
import { ThemeToggle } from "./ThemeToggle";
import { isWorkflowPath, MAX_SOURCE_BYTES, traceCalls, type TraceItem } from "@/lib/workflow/callTrace";

const DEMO_ENTRY = ".github/workflows/release.yml";
const demo = new Map([
  [DEMO_ENTRY, `name: Release
on: workflow_dispatch
jobs:
  publish:
    uses: ./.github/workflows/package.yml
    with: {channel: stable}
    secrets: inherit`],
  [".github/workflows/package.yml", `name: Package
on:
  workflow_call:
    inputs: {channel: {type: string, required: true}}
    outputs:
      artifact: {value: '\${{ jobs.build.outputs.artifact }}'}
jobs:
  build:
    runs-on: ubuntu-latest
    outputs: {artifact: '\${{ steps.bundle.outputs.artifact }}'}
    steps:
      - id: bundle
        uses: ./.github/actions/bundle
        with: {channel: '\${{ inputs.channel }}'}`],
  [".github/actions/bundle/action.yml", `name: Bundle
inputs: {channel: {required: true}}
outputs:
  artifact: {value: '\${{ steps.archive.outputs.file }}'}
runs:
  using: composite
  steps:
    - name: Prepare package
      shell: bash
      run: echo prepare
    - id: archive
      name: Record artifact name
      shell: bash
      run: echo "file=package.zip" >> "$GITHUB_OUTPUT"`],
]);

const button = "rounded-md border border-bg-border px-3 py-2 text-sm text-ink hover:border-status-running disabled:opacity-40";

export function CallExplorer({ teamEnabled = false }: { teamEnabled?: boolean }) {
  const [files, setFiles] = useState<Map<string, File> | null>(null);
  const [entry, setEntry] = useState("");
  const [rows, setRows] = useState<TraceItem[]>([]);
  const [cursor, setCursor] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const entries = files ? [...files.keys()].filter(isWorkflowPath).sort() : [...demo.keys()].filter(isWorkflowPath);

  async function open(path: string, selected: Map<string, File> | null) {
    const id = ++request.current;
    setFiles(selected); setEntry(path); setRows([]); setCursor(0); setError(""); setLoading(true);
    try {
      const trace = await traceCalls(path, async source => {
        if (!selected) return demo.get(source);
        const file = selected.get(source);
        if (file && file.size > MAX_SOURCE_BYTES) throw new Error(`File exceeds 1 MB: ${source}`);
        return file?.text();
      });
      if (id === request.current) setRows(trace);
    } catch (err) {
      if (id === request.current) setError(err instanceof Error ? err.message.split("\n")[0] : "Unable to read the workflow files.");
    } finally { if (id === request.current) setLoading(false); }
  }

  function chooseFolder(list: FileList | null) {
    if (!list?.length) return;
    const selected = new Map<string, File>();
    for (const file of Array.from(list)) {
      const path = file.webkitRelativePath.split("/").slice(1).join("/");
      if (isWorkflowPath(path) || /(?:^|\/)action\.ya?ml$/i.test(path)) selected.set(path, file);
    }
    const paths = [...selected.keys()].filter(isWorkflowPath).sort();
    if (!paths.length) {
      request.current++; setFiles(selected); setEntry(""); setRows([]); setLoading(false);
      setError("Choose the repository root containing .github/workflows and at least one workflow YAML file.");
    } else void open(paths[0], selected);
  }

  const row = rows[cursor];
  return <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-6 px-5 py-8">
    <header className="flex flex-wrap items-center justify-between gap-4"><ModuleNav active="calls" teamEnabled={teamEnabled} /><ThemeToggle /></header>
    <div><h1 className="text-3xl font-semibold text-ink">Workflow call explorer</h1>
      <p className="mt-2 max-w-3xl text-ink-300">Follow a job into a reusable workflow or composite action. Inspect input bindings and output declarations one step at a time. This source walkthrough runs entirely in your browser.</p></div>
    <section aria-label="Workflow source" className="flex flex-wrap items-end gap-4 rounded-xl border border-bg-border bg-bg-raised p-5">
      <label className="min-w-0 text-sm text-ink">Repository folder
        <input className="mt-2 block w-full max-w-sm text-ink-300 file:mr-3 file:rounded-md file:border file:border-bg-border file:bg-bg-panel file:px-3 file:py-2 file:text-ink"
          aria-label="Repository folder" type="file" multiple {...{ webkitdirectory: "" }}
          onChange={e => { chooseFolder(e.currentTarget.files); e.currentTarget.value = ""; }} />
      </label>
      <button type="button" className={button} onClick={() => void open(DEMO_ENTRY, null)}>Explore example</button>
      {entry && <label className="max-w-full text-sm text-ink">Entry workflow
        <select className="mt-2 block max-w-full rounded-md border border-bg-border bg-bg-panel px-2 py-2 text-ink" value={entry}
          onChange={e => void open(e.target.value, files)}>{entries.map(path => <option key={path}>{path}</option>)}</select>
      </label>}
    </section>
    {error && <p role="alert" className="text-status-failure">{error}</p>}
    {loading && <p role="status" className="text-ink-300">Reading referenced YAML…</p>}
    {row && <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="min-w-0 rounded-xl border border-bg-border bg-bg-raised p-4">
        <h2 className="mb-3 text-lg font-semibold text-ink">Call tree</h2>
        <ol className="max-h-[32rem] overflow-y-auto">{rows.map((item, index) =>
          <li key={index} style={{ paddingLeft: Math.min(item.depth, 5) * 10 }}>
            <button type="button" aria-label={`${item.kind} ${item.label}`} aria-current={index === cursor ? "step" : undefined}
              className={`w-full break-words rounded border-l-2 px-2 py-1.5 text-left text-sm ${index === cursor ? "border-status-running bg-status-running/10 text-ink" : "border-bg-border text-ink-300"}`}
              onClick={() => setCursor(index)}><span className="mr-2 text-xs text-ink-400">{item.kind}</span>{item.label}</button>
          </li>)}</ol>
      </section>
      <section className="min-w-0 rounded-xl border border-bg-border bg-bg-raised p-5">
        <div className="flex items-center justify-between gap-2">
          <button className={button} disabled={cursor === 0} onClick={() => setCursor(cursor - 1)}>Previous</button>
          <span className="text-xs text-ink-400">{cursor + 1} of {rows.length}</span>
          <button className={button} disabled={cursor === rows.length - 1} onClick={() => setCursor(cursor + 1)}>Next</button>
        </div>
        <div aria-live="polite" className="mt-6 space-y-3">
          <p className="text-sm text-ink-400">{row.kind}</p><h2 className="break-words text-2xl font-semibold text-ink">{row.label}</h2>
          <code className="block break-all text-xs text-ink-300">{row.source}</code>
          {row.note && <p className="break-words rounded-md border border-bg-border p-3 text-sm text-ink">{row.note}</p>}
          {row.bindings.length > 0 && <ul className="space-y-2 border-t border-bg-border pt-4 font-mono text-sm text-ink-300">
            {row.bindings.map((binding, index) => <li className="break-words" key={index}>{binding}</li>)}
          </ul>}
        </div>
      </section>
    </div>}
  </main>;
}
