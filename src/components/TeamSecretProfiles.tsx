"use client";

import { useEffect, useState } from "react";
import { request } from "@/lib/apiClient";
import type { SessionView } from "@/lib/engine/serialize";

export function TeamSecretProfiles({ session, onApplied }: {
  session: SessionView;
  onApplied: (view: SessionView) => void;
}) {
  const [profiles, setProfiles] = useState<string[]>([]);
  const [choice, setChoice] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const url = `/api/sessions/${encodeURIComponent(session.id)}/secret-profiles`;
  useEffect(() => {
    const controller = new AbortController();
    request<{profiles: string[]}>(url, {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      setProfiles(result.profiles);
      if (!result.profiles.length) setMessage("No simulation profiles are configured on this team instance.");
    }).catch(() => { if (!controller.signal.aborted) setMessage("Could not load simulation profiles."); });
    return () => controller.abort();
  }, [url]);

  async function apply(profile: string | null) {
    setBusy(true); setMessage("");
    try {
      const result = await request<{ session: SessionView }>(url, {method: "POST", body: JSON.stringify({profile})});
      onApplied(result.session);
      setMessage(profile === null ? "Simulated secrets cleared." : "Profile applied to subsequent steps.");
    } catch (err) { setMessage(err instanceof Error ? err.message : "Unable to apply profile."); }
    finally { setBusy(false); }
  }

  const names = session.config.secretNames;
  const button = "rounded border border-bg-border px-2 py-1.5 text-xs text-ink disabled:opacity-50";
  return <section className="space-y-2 rounded-md border border-bg-border bg-bg-panel p-3">
    <label className="block text-sm text-ink">Simulation secret profile
      <select value={choice} onChange={e => setChoice(e.target.value)} className="mt-1 block max-w-full rounded border border-bg-border bg-bg-raised p-1.5">
        <option value="">Choose a profile</option>
        {profiles.map(profile => <option key={profile} value={profile}>{profile}</option>)}
      </select>
    </label>
    <p className="text-xs text-ink-400">A profile replaces the current secret names with masked dummy values. Use it to test conditions that check whether a secret exists.</p>
    <p className="break-words text-xs text-ink-300">Present in this session: {names.length ? names.join(", ") : "none"}</p>
    <div className="flex gap-2">
      <button className={button} disabled={busy || !choice} onClick={() => apply(choice)}>Apply profile</button>
      <button className={button} disabled={busy || !names.length} onClick={() => apply(null)}>Clear simulated secrets</button>
    </div>
    {message && <p role="status" className="text-xs text-ink-300">{message}</p>}
  </section>;
}
