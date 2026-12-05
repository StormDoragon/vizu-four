import { ReleaseApp } from "@/components/ReleaseApp";
import { configuredAiProvider } from "@/lib/ai/provider";
import { isPrivateTeam } from "@/lib/deployment";

export const metadata = { title: "Vizu Release Intelligence" };
export const dynamic = "force-dynamic";
export default function ReleasePage() { return <ReleaseApp provider={configuredAiProvider()?.source ?? null} teamEnabled={isPrivateTeam()} />; }
