import { NextResponse, type NextRequest } from "next/server";
import { isPrivateTeam } from "./lib/deployment";
import { authenticatedTeamUser, teamOrigin, validTeamWrite } from "./lib/team/identity";

export function proxy(req: NextRequest) {
  if (!isPrivateTeam()) return NextResponse.next();
  const headers = { "Cache-Control": "private, no-store" };
  const origin = teamOrigin();
  if (!origin || !/^[a-f0-9]{64}$/i.test(process.env.VIZU_PROXY_KEY ?? "")) {
    return NextResponse.json({ error: "Private team access is not configured." }, { status: 503, headers });
  }
  if (!authenticatedTeamUser(req)) {
    return NextResponse.json({ error: "Sign in through your team's gateway." }, { status: 401, headers });
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !validTeamWrite(req, origin)) {
    return NextResponse.json({ error: "Use the configured team origin." }, { status: 403, headers });
  }
  const response = NextResponse.next();
  response.headers.set("Cache-Control", headers["Cache-Control"]);
  return response;
}
