import { NextResponse } from "next/server";
import { isPrivateTeam } from "@/lib/deployment";
import { getOwnedSession } from "@/lib/engine/ownership";
import { toSessionView } from "@/lib/engine/serialize";
import { EngineError } from "@/lib/engine/errors";
import { errorResponse, readJsonBody } from "@/lib/http";
import { applySimulatedSecretNames, PROFILE_CONFIG_ERROR, readSecretProfiles } from "@/lib/team/secretProfiles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Context) {
  if (!isPrivateTeam() || !await getOwnedSession((await params).id)) return errorResponse(404, "Session not found");
  try {
    const profiles = await readSecretProfiles();
    return NextResponse.json({ profiles: [...profiles.keys()].sort() }, {headers: {"Cache-Control": "private, no-store"}});
  } catch { return errorResponse(503, PROFILE_CONFIG_ERROR); }
}

export async function POST(req: Request, { params }: Context) {
  const session = isPrivateTeam() && await getOwnedSession((await params).id);
  if (!session) return errorResponse(404, "Session not found");
  const body = await readJsonBody<{profile?: unknown}>(req, 512);
  if (!body || Object.keys(body).length !== 1 || !Object.hasOwn(body, "profile") ||
      !(body.profile === null || typeof body.profile === "string")) {
    return errorResponse(400, "Provide a configured profile name or null to clear simulated secrets.");
  }
  try {
    const names = body.profile === null ? [] : (await readSecretProfiles()).get(body.profile);
    if (!names) return errorResponse(400, "Unknown simulation profile.");
    applySimulatedSecretNames(session, names);
    return NextResponse.json({ session: toSessionView(session) }, {headers: {"Cache-Control": "private, no-store"}});
  } catch (err) {
    return err instanceof EngineError ? errorResponse(400, err.message) : errorResponse(503, PROFILE_CONFIG_ERROR);
  }
}
