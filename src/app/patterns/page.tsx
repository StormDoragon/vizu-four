import { isPrivateTeam } from "@/lib/deployment";
import { FailurePatternSettings } from "@/components/FailurePatternSettings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Local failure patterns · Vizu Four" };

export default function PatternsPage() {
  return <FailurePatternSettings tabOnly={isPrivateTeam()} />;
}
