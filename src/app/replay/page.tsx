import { RunReplayApp } from "@/components/RunReplayApp";
import { isPrivateTeam } from "@/lib/deployment";
export const dynamic = "force-dynamic";

export const metadata = { title: "Replay a GitHub Actions run · Vizu Four" };
export default function ReplayPage() { return <RunReplayApp teamEnabled={isPrivateTeam()} />; }
