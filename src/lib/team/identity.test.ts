import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../../proxy";
import { isSimulationOnly } from "../deployment";
import { authenticatedTeamUser, teamOwnerId } from "./identity";

const key = "a1".repeat(32);
const origin = "https://vizu.example.test";
const identity = { "x-vizu-proxy-key": key, "x-forwarded-email": "Alice@Example.test" };
const request = (headers: Record<string, string>, method = "GET") =>
  new NextRequest("http://vizu:3000/api/config", { headers, method });

describe("private team gateway", () => {
  beforeEach(() => {
    vi.stubEnv("VIZU_TEAM_MODE", "1");
    vi.stubEnv("VIZU_PROXY_KEY", key);
    vi.stubEnv("VIZU_TEAM_ORIGIN", origin);
    vi.stubEnv("VIZU_DEMO_MODE", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("admits an identity attested by the gateway and forces simulation", () => {
    expect(authenticatedTeamUser(request(identity))).toBe("alice@example.test");
    expect(proxy(request(identity)).headers.get("x-middleware-next")).toBe("1");
    expect(proxy(request(identity)).headers.get("cache-control")).toContain("no-store");
    expect(teamOwnerId("alice@example.test")).not.toBe(teamOwnerId("bob@example.test"));
    expect(isSimulationOnly()).toBe(true);
  });

  it("requires both gateway credentials and an unambiguous identity", () => {
    for (const headers of [
      {}, { "x-forwarded-email": "alice@example.test" },
      { ...identity, "x-vizu-proxy-key": "b2".repeat(32) },
      { ...identity, "x-forwarded-email": "alice@example.test, bob@example.test" },
    ]) expect(proxy(request(headers as Record<string, string>)).status).toBe(401);
  });

  it("checks the external origin for browser writes and permits explicit CLI clients", () => {
    expect(proxy(request(identity, "PUT")).status).toBe(403);
    expect(proxy(request({ ...identity, origin: "https://elsewhere.example" }, "POST")).status).toBe(403);
    expect(proxy(request({ ...identity, origin, "sec-fetch-site": "cross-site" }, "DELETE")).status).toBe(403);
    expect(proxy(request({ ...identity, origin }, "PATCH")).status).toBe(200);
    expect(proxy(request({ ...identity, "x-vizu-client": "cli" }, "POST")).status).toBe(200);
  });

  it("fails closed on invalid configuration and leaves public mode independent", () => {
    vi.stubEnv("VIZU_TEAM_MODE", "enabled");
    vi.stubEnv("VIZU_TEAM_ORIGIN", "http://vizu:3000");
    expect(proxy(request(identity)).status).toBe(503);
    vi.stubEnv("VIZU_TEAM_MODE", "off");
    expect(proxy(request({})).status).toBe(200);
    expect(authenticatedTeamUser(request(identity))).toBeNull();
    expect(isSimulationOnly()).toBe(false);
  });
});
