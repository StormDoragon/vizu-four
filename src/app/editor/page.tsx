import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { EditorSession } from "@/components/EditorSession";
import { isPrivateTeam, isSimulationOnly } from "@/lib/deployment";

export default async function EditorPage() {
  const host = (await headers()).get("host") ?? "";
  if (isPrivateTeam() || !/^127\.0\.0\.1(?::[0-9]+)?$/.test(host)) notFound();
  if (!isSimulationOnly()) {
    return <main className="mx-auto max-w-xl p-8 text-ink">
      <h1 className="mb-2 text-xl font-semibold">Start the local simulator</h1>
      <p>Set <code>VIZU_DEMO_MODE=1</code> on the local Vizu Four server, restart it, and reopen this workflow from your editor.</p>
    </main>;
  }
  return <EditorSession />;
}
