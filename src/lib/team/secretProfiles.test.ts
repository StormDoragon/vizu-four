import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { parseWorkflow } from "../workflow/parser";
import { controlStep, createSession } from "../engine/session";
import { validateRunConfigPatch, validateWhatIfPatch } from "../engine/validateRequest";
import { maskSecrets, secretsToMask } from "../engine/masking";
import { getOwnedSession } from "../engine/ownership";
import { GET, POST } from "../../app/api/sessions/[id]/secret-profiles/route";
import { parseSecretProfiles, PROFILE_CONFIG_ERROR } from "./secretProfiles";

vi.mock("../engine/ownership", () => ({ getOwnedSession: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });
const url = "https://vizu.example/api/sessions/id/secret-profiles";
const params = {params: Promise.resolve({id: "id"})};
const post = (body: unknown) => POST(new Request(url, {method:"POST", body: JSON.stringify(body)}), params);
const workflow = parseWorkflow(`jobs:
  build:
    steps:
      - uses: example/no-op@v1
        if: secrets.REGISTRY_TOKEN != ''
      - uses: example/no-op@v1
        if: secrets.REGISTRY_TOKEN != ''`).workflow!;

it("accepts only profiles containing valid names, without echoing supplied material", () => {
  expect(parseSecretProfiles('{"test":["A","B2"]}').get("test")).toEqual(["A","B2"]);
  for (const raw of ['{"test":{"A":"private-value"}}', '{"test":["A","A"]}', '{"test":["A=value"]}',
    '{"bad/name":[]}', '{"test":', '[]', JSON.stringify({test:Array(65).fill("A")})]) {
    expect(() => parseSecretProfiles(raw)).toThrow(PROFILE_CONFIG_ERROR);
  }
});

it("applies and clears a profile through the owned session endpoint and preserves historical masking", async () => {
  vi.stubEnv("VIZU_TEAM_MODE", "1");
  const dir = await mkdtemp(join(tmpdir(), "vizu-fixtures-"));
  try {
    const file = join(dir, "profiles.json");
    await writeFile(file, '{"release":["REGISTRY_TOKEN"]}');
    vi.stubEnv("VIZU_TEAM_SECRET_PROFILES_FILE", file);
    const session = createSession({ownerId:"member", workspaceDir:dir, workflow});
    vi.mocked(getOwnedSession).mockResolvedValue(session);
    expect(session.config.secrets).toEqual({});
    expect(validateRunConfigPatch({secrets:{X:"manual"}})).toMatch(/profile/);
    expect(validateWhatIfPatch({secrets:{X:"manual"}})).toMatch(/profile/);
    expect(await (await GET(new Request(url), params)).json()).toEqual({profiles:["release"]});
    expect((await post({profile:"release",values:{X:"manual"}})).status).toBe(400);
    expect((await post({profile:"missing"})).status).toBe(400);
    const out = await post({profile:"release"});
    expect(out.status).toBe(200);
    const value = session.config.secrets.REGISTRY_TOKEN;
    expect(value).toMatch(/^vizu-simulated:/);
    expect(await out.text()).not.toContain(value);
    expect((await controlStep(session, session.laneOrder[0])).outcome).toBe("success");
    expect((await post({profile:null})).status).toBe(200);
    expect(session.config.secrets).toEqual({});
    expect((await controlStep(session, session.laneOrder[0])).outcome).toBe("skipped");
    expect(maskSecrets(value, secretsToMask(session.config.secrets, session.retiredSecretValues))).toBe("***");
    await writeFile(file, '{"release":{"REGISTRY_TOKEN":"private-value"}}');
    const failed = await post({profile:"release"});
    expect(failed.status).toBe(503);
    expect(await failed.text()).not.toContain("private-value");
  } finally { await rm(dir, {recursive:true, force:true}); }
});

it("hides the endpoints outside team mode and from nonowners", async () => {
  vi.stubEnv("VIZU_TEAM_MODE", "0");
  expect((await GET(new Request(url), params)).status).toBe(404);
  expect(getOwnedSession).not.toHaveBeenCalled();
  expect(validateWhatIfPatch({secrets:{X:"local-only"}})).toBeNull();
  vi.stubEnv("VIZU_TEAM_MODE", "1");
  vi.mocked(getOwnedSession).mockResolvedValue(null);
  expect((await GET(new Request(url), params)).status).toBe(404);
  expect((await post({profile:null})).status).toBe(404);
});
