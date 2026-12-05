import { ShareOpener } from "@/components/ShareOpener";
import Link from "next/link";
import { isPrivateTeam } from "@/lib/deployment";

export const dynamic = "force-dynamic";

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  if (isPrivateTeam()) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-8">
        <h1 className="text-2xl font-semibold">Open a team workflow</h1>
        <p>Ask the owner to share the saved workflow with your sign-in email.</p>
        <Link className="underline" href="/history">Open team history</Link>
      </main>
    );
  }
  const { token } = await params;
  return <ShareOpener token={token} />;
}
