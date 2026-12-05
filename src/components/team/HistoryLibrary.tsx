"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listHistory } from "@/lib/team/historyClient";

export function HistoryLibrary() {
  const [data, setData] = useState<Awaited<ReturnType<typeof listHistory>>>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    listHistory().then(result => { if (active) setData(result); })
      .catch((err: Error) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [attempt]);

  return <section className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-3xl font-semibold text-ink">Team history</h1>
        {data && <p className="mt-1 break-all text-sm text-ink-400">Signed in as {data.user}</p>}
      </div>
      {data && <Link className="rounded-md bg-status-running px-4 py-2 font-medium text-bg" href="/history/new">Save a workflow</Link>}
    </header>
    {error ? <div role="alert" className="space-x-3 text-status-failure">{error}
      <button className="underline" onClick={() => { setError(""); setAttempt(n => n + 1); }}>Try again</button>
    </div> : !data ? <p role="status">Loading saved workflows…</p> : data.items.length === 0 ?
      <div className="rounded-xl border border-bg-border bg-bg-panel p-6">
        <h2 className="font-medium">No saved workflows yet</h2>
        <p className="mt-2 text-sm text-ink-400">Save a workflow to revisit its source, or ask its owner to share it with your sign-in email.</p>
      </div> :
      <ul className="divide-y divide-bg-border rounded-xl border border-bg-border bg-bg-panel">
        {data.items.map(item => <li key={item.id}>
          <Link className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-bg-raised" href={"/history/" + encodeURIComponent(item.id)}>
            <div className="min-w-0"><h2 className="break-words font-medium text-status-running">{item.title}</h2>
              <p className="mt-1 break-all text-xs text-ink-400">{item.owner} · {item.jobCount} {item.jobCount === 1 ? "job" : "jobs"}</p></div>
            <div className="text-sm text-ink-400"><span className="capitalize">{item.role}</span> · Updated <time dateTime={item.updatedAt}>{item.updatedAt.slice(0, 10)}</time></div>
          </Link>
        </li>)}
      </ul>}
  </section>;
}
