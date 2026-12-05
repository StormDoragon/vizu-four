import { NextResponse } from "next/server";
import { isPrivateTeam, isSimulationOnly } from "@/lib/deployment";
import { configuredAiProvider } from "@/lib/ai/provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Deployment-shape flags the client needs before it creates a session -
 * chiefly whether to offer the real-working-tree opt-in at all, rather than
 * showing it and then failing every attempt with a 403.
 */
export async function GET() {
  const aiProvider = configuredAiProvider()?.source ?? null;
  return NextResponse.json({
    simulationOnly: isSimulationOnly(),
    ...(isPrivateTeam() && { teamEnabled: true }),
    aiProviderEnabled: Boolean(aiProvider),
    aiProvider,
  });
}
