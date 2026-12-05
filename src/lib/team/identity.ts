import { createHash, timingSafeEqual } from "node:crypto";
import { isPrivateTeam } from "../deployment";

export function normalizeTeamEmail(raw: string | null): string | null {
  const email = raw?.trim().toLowerCase();
  return email && email.length <= 254 && /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z0-9-]+$/.test(email) ? email : null;
}

// Both headers must be supplied by the trusted OIDC gateway. The browser never sees the key.
export function authenticatedTeamUser(req: Pick<Request, "headers">): string | null {
  if (!isPrivateTeam()) return null;
  const key = process.env.VIZU_PROXY_KEY ?? "";
  const supplied = req.headers.get("x-vizu-proxy-key") ?? "";
  if (!/^[a-f0-9]{64}$/i.test(key) || !/^[a-f0-9]{64}$/i.test(supplied)) return null;
  if (!timingSafeEqual(Buffer.from(key), Buffer.from(supplied))) return null;
  return normalizeTeamEmail(req.headers.get("x-forwarded-email"));
}

export function teamOwnerId(user: string): string {
  return "team:" + createHash("sha256").update(user).digest("hex");
}

/** The configured *external* origin is authoritative behind TLS termination. */
export function teamOrigin(): string | null {
  const configured = process.env.VIZU_TEAM_ORIGIN;
  if (!configured) return null;
  try {
    const url = new URL(configured);
    return url.protocol === "https:" && url.origin === configured ? configured : null;
  } catch {
    return null;
  }
}

export function validTeamWrite(req: Pick<Request, "headers">, origin: string): boolean {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const from = req.headers.get("origin");
  return from === origin || (from === null && req.headers.get("x-vizu-client") === "cli");
}
