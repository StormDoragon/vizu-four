import { notFound } from "next/navigation";
import { isPrivateTeam } from "@/lib/deployment";
import { ModuleNav } from "@/components/ModuleNav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team history · Vizu Four" };

export default function HistoryLayout({ children }: { children: React.ReactNode }) {
  if (!isPrivateTeam()) notFound();
  return <main className="mx-auto min-h-screen max-w-5xl space-y-7 px-4 py-8 sm:px-8">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <ModuleNav active="history" teamEnabled />
      <a className="text-sm text-ink-400 underline" href="/oauth2/sign_out">Sign out</a>
    </header>
    {children}
  </main>;
}
