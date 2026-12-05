import { CallExplorer } from "@/components/CallExplorer";
import { isPrivateTeam } from "@/lib/deployment";
export const dynamic = "force-dynamic";

export const metadata = { title: "Workflow call explorer · Vizu" };

export default function CallsPage() {
  return <CallExplorer teamEnabled={isPrivateTeam()} />;
}
