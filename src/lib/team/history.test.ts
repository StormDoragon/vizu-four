import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as list, POST as create } from "@/app/api/history/route";
import { GET as details, PATCH as update, DELETE as remove } from "@/app/api/history/[id]/route";
import { PUT as share } from "@/app/api/history/[id]/members/route";

const origin = "https://workflows.example.org";
const owner = "owner@example.org";
const editor = "editor@example.org";
const guest = "guest@example.org";
const proof = "ab".repeat(32);
const key = "10".repeat(32);
const source = { title: "A private build title", workflowYaml: "jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo workflow-source-marker\n" };
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
function request(method: string, user = owner, body?: unknown) {
  return new Request(origin + "/api/history", {
    method, headers: { "content-type": "application/json", "origin": origin, "x-vizu-proxy-key": proof, "x-forwarded-email": user },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe.skipIf(!process.getBuiltinModule?.("node:sqlite"))("private saved workflow API", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "vizu-history-test-"));
    vi.stubEnv("VIZU_TEAM_MODE", "1");
    vi.stubEnv("VIZU_TEAM_ORIGIN", origin);
    vi.stubEnv("VIZU_PROXY_KEY", proof);
    vi.stubEnv("VIZU_HISTORY_KEY", key);
    vi.stubEnv("VIZU_HISTORY_DIR", dir);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("opens only behind the authenticated team gateway and requires the team origin for writes", async () => {
    const spoofed = request("GET");
    spoofed.headers.delete("x-vizu-proxy-key");
    expect((await list(spoofed)).status).toBe(401);
    const wrongOrigin = request("POST", owner, source);
    wrongOrigin.headers.set("origin", "https://elsewhere.example");
    expect((await create(wrongOrigin)).status).toBe(403);
    vi.stubEnv("VIZU_TEAM_MODE", "0");
    expect((await list(request("GET"))).status).toBe(404);
  });

  it("restores encrypted source and title with the correct key and rejects extra runtime data", async () => {
    const saved = await create(request("POST", owner, source));
    expect(saved.status).toBe(201);
    expect(saved.headers.get("cache-control")).toContain("no-store");
    const { item } = await saved.json();
    expect(item).toMatchObject({ title: source.title, jobCount: 1, version: 1, role: "owner" });
    const bytes = readFileSync(path.join(dir, "history.sqlite"));
    expect(bytes.includes(Buffer.from("workflow-source-marker"))).toBe(false);
    expect(bytes.includes(Buffer.from(source.title))).toBe(false);
    expect((await (await details(request("GET"), ctx(item.id))).json()).workflowYaml).toBe(source.workflowYaml);
    const invalid = await create(request("POST", owner, { ...source, config: { secrets: { example: "discard-me" } } }));
    expect(invalid.status).toBe(400);
    vi.stubEnv("VIZU_HISTORY_KEY", "32".repeat(32));
    expect((await create(request("POST", owner, source))).status).toBe(503);
    vi.stubEnv("VIZU_HISTORY_KEY", key);
    expect((await (await list(request("GET"))).json()).items).toHaveLength(1);
  });

  it("scopes history, source, membership and the activity trail by role", async () => {
    const { item } = await (await create(request("POST", owner, source))).json();
    const target = ctx(item.id);
    expect((await details(request("GET", guest), target)).status).toBe(404);
    expect((await (await list(request("GET", editor))).json()).items).toEqual([]);
    expect((await share(request("PUT", owner, { email: editor.toUpperCase(), role: "viewer" }), target)).status).toBe(200);
    const view = await (await details(request("GET", editor), target)).json();
    expect(view.item.role).toBe("viewer");
    expect(view.workflowYaml).toBe(source.workflowYaml);
    expect(view.members).toBeUndefined();
    expect(view.audit).toBeUndefined();
    expect((await update(request("PATCH", editor, { ...source, version: 1 }), target)).status).toBe(403);
    await share(request("PUT", owner, { email: editor, role: "editor" }), target);
    expect((await (await details(request("GET", editor), target)).json()).workflowYaml).toBe(source.workflowYaml);
    expect((await share(request("PUT", editor, { email: guest, role: "editor" }), target)).status).toBe(403);
    expect((await remove(request("DELETE", editor), target)).status).toBe(403);
    const parallel = await Promise.all([1, 2].map(n => update(request("PATCH", editor, { ...source, title: "Edit " + n, version: 1 }), target)));
    expect(parallel.map(r => r.status).sort()).toEqual([200, 409]);
    await share(request("PUT", owner, { email: editor, role: null }), target);
    expect((await details(request("GET", editor), target)).status).toBe(404);
    const ownerView = await (await details(request("GET"), target)).json();
    expect(ownerView.audit.map((e: { action: string }) => e.action)).toEqual(["revoked", "updated", "shared-editor", "shared-viewer", "created"]);
    expect(ownerView.members).toEqual([]);
    expect((await remove(request("DELETE"), target)).status).toBe(200);
    expect((await details(request("GET"), target)).status).toBe(404);
  });

  it("enforces per-account and per-workflow bounds", async () => {
    expect((await create(request("POST", owner, { ...source, title: "x".repeat(101) }))).status).toBe(400);
    expect((await create(request("POST", owner, { ...source, workflowYaml: source.workflowYaml + "# " + "a".repeat(128 * 1024) }))).status).toBe(400);
    for (let i = 0; i < 30; i++) expect((await create(request("POST", owner, source))).status).toBe(201);
    expect((await create(request("POST", owner, source))).status).toBe(409);
    expect((await create(request("POST", guest, source))).status).toBe(201);
  });

  it("encrypts valid breakpoints and rejects duplicates, out-of-range and stale step references", async () => {
    const selected = ["build:step-0"];
    const saved = await create(request("POST", owner, { ...source, breakpoints: selected }));
    expect(saved.status).toBe(201);
    const target = ctx((await saved.json()).item.id);
    expect((await (await details(request("GET"), target)).json()).breakpoints).toEqual(selected);
    expect(readFileSync(path.join(dir, "history.sqlite")).includes(Buffer.from(selected[0]))).toBe(false);
    for (const invalid of [["build:step-99"], [selected[0], selected[0]], Array(129).fill(selected[0]), "build:step-0", null]) {
      expect((await create(request("POST", owner, { ...source, breakpoints: invalid }))).status).toBe(400);
    }
    const other = { ...source, workflowYaml: source.workflowYaml.replace("build:", "test:") };
    expect((await update(request("PATCH", owner, { ...other, version: 1 }), target)).status).toBe(400);
    expect((await update(request("PATCH", owner, { ...other, version: 1, breakpoints: ["test:step-0"] }), target)).status).toBe(200);
  });

  it("upgrades an existing source-only history after verifying its key", async () => {
    const { item } = await (await create(request("POST", owner, source))).json();
    const open = () => new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path.join(dir, "history.sqlite"));
    const legacy = open();
    legacy.exec("ALTER TABLE saves DROP COLUMN breakpoints; PRAGMA user_version=1");
    legacy.close();
    vi.stubEnv("VIZU_HISTORY_KEY", "32".repeat(32));
    expect((await list(request("GET"))).status).toBe(503);
    const check = open();
    expect(check.prepare("PRAGMA user_version").get()?.user_version).toBe(1);
    check.close();
    vi.stubEnv("VIZU_HISTORY_KEY", key);
    const migrated = await (await details(request("GET"), ctx(item.id))).json();
    expect(migrated.workflowYaml).toBe(source.workflowYaml);
    expect(migrated.breakpoints).toEqual([]);
  });
});
