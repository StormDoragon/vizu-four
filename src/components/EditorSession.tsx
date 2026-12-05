"use client";

import { useRef, useState } from "react";
import { DebuggerApp } from "./DebuggerApp";
import { createSession, getDeploymentConfig } from "@/lib/apiClient";
import { editorEndpoint, mirrorMarkers, validMarker, type EditorConnection } from "@/lib/editorBridge";

export function EditorSession() {
  const [ready, setReady] = useState<{ id: string; connection: EditorConnection } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const opening = useRef(false);

  async function open() {
    if (opening.current) return;
    opening.current = true;
    setLoading(true);
    setError("");
    try {
      const endpoint = editorEndpoint(window.location.hash);
      if (!endpoint) throw new Error("Open a workflow with the Vizu Four command in VS Code or Cursor.");
      const config = await getDeploymentConfig();
      if (config.teamEnabled || !config.simulationOnly) throw new Error("Editor sessions require a local simulation-only instance with team mode off.");
      const result = await fetch(`${endpoint}/workflow`, { credentials: "omit", cache: "no-store", redirect: "error" });
      if (!result.ok) throw new Error("The editor handoff expired. Launch the workflow again.");
      const { workflowYaml, sourcePath, breakpoints, changed } = await result.json();
      if (changed) throw new Error("The file changed. Launch the workflow again from your editor.");
      if (typeof workflowYaml !== "string" || typeof sourcePath !== "string" ||
          !Array.isArray(breakpoints) || !breakpoints.every(validMarker)) throw new Error("Invalid editor handoff.");
      const { session } = await createSession(workflowYaml, { sourcePath });
      await mirrorMarkers(session.id, new Map(), breakpoints, () => {});
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setReady({ id: session.id, connection: { endpoint, initial: breakpoints, source: workflowYaml } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open this workflow.");
    } finally {
      opening.current = false;
      setLoading(false);
    }
  }
  if (ready) return <DebuggerApp sessionId={ready.id} editor={ready.connection} />;
  return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6 text-ink">
    <h1 className="text-2xl font-semibold">Debug the workflow from your editor</h1>
    <p className="text-ink-300">Open the current file in the local simulator. Gutter breakpoints follow the session as you add or remove them.</p>
    <button className="self-start rounded-md bg-status-running px-4 py-2 text-white disabled:opacity-50" onClick={open} disabled={loading}>
      {loading ? "Opening workflow…" : "Open simulation"}
    </button>
    {error && <p role="alert" className="text-status-failure">{error}</p>}
  </main>;
}
