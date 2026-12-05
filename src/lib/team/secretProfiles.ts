import { open } from "node:fs/promises";
import { applyWhatIf } from "../engine/session";
import type { DebugSession } from "../engine/types";

const MAX_BYTES = 64 * 1024;
const PROFILE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;
export const PROFILE_CONFIG_ERROR = "The configured simulation profiles could not be loaded. Check the mounted JSON file.";

export function parseSecretProfiles(text: string): Map<string, string[]> {
  const invalid = () => new Error(PROFILE_CONFIG_ERROR);
  let raw: unknown;
  if (Buffer.byteLength(text) > MAX_BYTES) throw invalid();
  try { raw = JSON.parse(text); } catch { throw invalid(); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid();
  const entries = Object.entries(raw);
  if (entries.length > 64) throw invalid();
  const profiles = new Map<string, string[]>();
  for (const [name, names] of entries) {
    if (!PROFILE.test(name) || !Array.isArray(names) || names.length > 64 ||
        !names.every(key => typeof key === "string" && SECRET_NAME.test(key)) ||
        new Set(names).size !== names.length) throw invalid();
    profiles.set(name, names);
  }
  return profiles;
}

export async function readSecretProfiles() {
  const path = process.env.VIZU_TEAM_SECRET_PROFILES_FILE;
  if (!path) return new Map<string, string[]>();
  try {
    const file = await open(path, "r");
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error();
      // One extra byte detects a file that grew since stat; the mount is operator-owned.
      const data = Buffer.alloc(stat.size + 1);
      let count = 0;
      while (count < data.length) {
        const { bytesRead } = await file.read(data, count, data.length - count, count);
        if (!bytesRead) break;
        count += bytesRead;
      }
      if (count !== stat.size) throw new Error();
      return parseSecretProfiles(data.toString("utf8", 0, count));
    } finally { await file.close(); }
  } catch { throw new Error(PROFILE_CONFIG_ERROR); }
}

export function applySimulatedSecretNames(session: DebugSession, names: string[]) {
  const secrets: Record<string, string | null> = Object.fromEntries(
    Object.keys(session.config.secrets).map(name => [name, null]),
  );
  for (const name of names) secrets[name] = `vizu-simulated:${name}:fixture`;
  applyWhatIf(session, { secrets });
}
