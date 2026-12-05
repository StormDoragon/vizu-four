import { DebuggerApp } from "@/components/DebuggerApp";
import { isPrivateTeam } from "@/lib/deployment";

export default async function DebugPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DebuggerApp sessionId={id} teamEnabled={isPrivateTeam()} />;
}
