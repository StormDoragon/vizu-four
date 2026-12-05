"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import {
  forgetPatterns, patternLabels, patternSnapshot, readPatterns, setPatternConsent,
  subscribePatterns, type FailureCategory,
} from "@/lib/failurePatterns";

export function FailurePatternSettings({ tabOnly }: { tabOnly: boolean }) {
  const raw = useSyncExternalStore(subscribePatterns, () => patternSnapshot(tabOnly), () => null);
  const { enabled, counts } = readPatterns(raw);
  const [message, setMessage] = useState("");
  const location = tabOnly ? "this tab" : "this browser profile";
  const ranked = (Object.entries(counts) as [FailureCategory, number][]).sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const button = "rounded-md border border-bg-border px-3 py-2 text-sm text-ink hover:bg-bg-panel";

  return <main className="mx-auto max-w-2xl space-y-5 p-6 text-ink">
    <Link href="/" className="text-sm text-status-running underline">Back to Debug</Link>
    <h1 className="text-3xl font-semibold">Local failure patterns</h1>
    <p>Count the failure categories you inspect, such as timeouts or missing dependencies. The debugger shows a count beside a diagnosis when that pattern recurs.</p>
    <p className="text-sm text-ink-400">Only category names and totals stay in {location}. Workflow text, logs, credentials and identifiers are excluded. Counts stay out of requests to the server and AI providers. {tabOnly ? "Reloading or closing the tab erases the counts and consent." : "People using the same browser profile can see these totals."}</p>
    <div className="flex flex-wrap gap-3">
      <button className={button} aria-pressed={enabled} onClick={async () => {
        const ok = await setPatternConsent(tabOnly, !enabled);
        setMessage(ok ? (enabled ? "Counting paused." : "Counting enabled for future diagnoses.") : "Unable to save the setting in this browser.");
      }}>{enabled ? "Pause counting" : "Enable counting"}</button>
      {raw && <button className={button} onClick={async () => {
        setMessage(await forgetPatterns(tabOnly) ? "Counts erased and counting turned off." : "Unable to erase these counts.");
      }}>Erase counts and turn off</button>}
    </div>
    <p role="status" className="text-sm text-ink-300">{message}</p>
    {ranked.length ? <dl className="divide-y divide-bg-border">{ranked.map(([category, n]) =>
      <div key={category} className="flex justify-between py-2"><dt>{patternLabels[category]}</dt><dd>{n}</dd></div>
    )}</dl> : <p className="text-sm text-ink-400">No failure categories recorded.</p>}
  </main>;
}
