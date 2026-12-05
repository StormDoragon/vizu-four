import Link from "next/link";

export function ModuleNav({ active, teamEnabled = false }: { active: "debug" | "replay" | "calls" | "release" | "history"; teamEnabled?: boolean }) {
  const modules = [["debug", "/", "Debug"], ["replay", "/replay", "Replay"], ["calls", "/calls", "Calls"], ["release", "/release", "Release"]];
  if (teamEnabled) modules.push(["history", "/history", "Team history"]);
  return <nav aria-label="Vizu modules" className="flex flex-wrap gap-2 text-sm">
    {modules.map(([module, href, label]) => (
      <Link key={module} href={href} aria-current={active === module ? "page" : undefined}
        className={`rounded-md border px-3 py-1.5 ${active === module ? "border-status-running bg-status-running/10 text-ink" : "border-bg-border text-ink-400 hover:text-ink"}`}>{label}</Link>
    ))}
  </nav>;
}
