import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Exercise the production HTTP boundary with test identities and a disposable database.
// The OIDC provider and TLS gateway are a separate operator-managed integration.
const storage = await mkdtemp(path.join(os.tmpdir(), "vizu-team-smoke-"));
const key = randomBytes(32).toString("hex");
const external = "https://vizu.example.test";
const local = "http://127.0.0.1:3223";
const alice = "alice@example.test";
const bob = "bob@example.test";
const workflowYaml = "name: Example\non: push\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n";
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3223"], {
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, VIZU_TEAM_MODE: "1", VIZU_DEMO_MODE: "0", VIZU_TEAM_ORIGIN: external,
    VIZU_PROXY_KEY: key, VIZU_HISTORY_DIR: storage, VIZU_HISTORY_KEY: randomBytes(32).toString("hex"),
    ANTHROPIC_API_KEY: "", VIZU_LOCAL_AI_URL: "" },
});
let log = "";
for (const stream of [child.stdout, child.stderr]) stream.on("data", data => { log = (log + data).slice(-5000); });
const stopped = once(child, "exit");
function call(url, user, method = "GET", body) {
  return fetch(local + url, { method, redirect: "manual", headers: {
    "x-vizu-proxy-key": key, "x-forwarded-email": user, origin: external, "content-type": "application/json",
  }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
}
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("Private team server exited before startup");
    try { ready = (await fetch(local + "/api/config", { signal: AbortSignal.timeout(1000) })).status === 401; } catch {}
    if (ready) break;
    await delay(250);
  }
  assert.ok(ready, "Private gateway must reject unsigned requests");
  const config = await (await call("/api/config", alice)).json();
  assert.equal(config.teamEnabled, true);
  assert.equal(config.simulationOnly, true);
  for (const route of ["/history", "/replay", "/calls"]) assert.equal((await call(route, alice)).status, 200, route);
  const saved = await call("/api/history", alice, "POST", { title: "Sample CI", workflowYaml });
  assert.equal(saved.status, 201);
  const { item } = await saved.json();
  const url = "/api/history/" + item.id;
  assert.equal((await call(url, bob)).status, 404);
  assert.equal((await call(url + "/members", alice, "PUT", { email: bob, role: "viewer" })).status, 200);
  assert.equal((await (await call(url, bob)).json()).workflowYaml, workflowYaml);
  assert.equal((await call(url, bob, "PATCH", { title: "Changed", workflowYaml, version: item.version })).status, 403);
  const { session } = await (await call("/api/sessions", bob, "POST", { workflowYaml })).json();
  assert.equal(session.simulationOnly, true);
  assert.equal((await call("/api/sessions/" + session.id, alice)).status, 404);
  assert.equal((await call("/api/sessions/" + session.id, bob)).status, 200);
  assert.equal((await call(url + "/members", alice, "PUT", { email: bob, role: null })).status, 200);
  assert.equal((await call(url, bob)).status, 404);
  assert.equal((await call(url, alice, "DELETE")).status, 200);
  console.log("Private team production smoke passed: identity, simulation, saving, reading, permissions, revocation, deletion.");
} catch (err) {
  console.error(log);
  throw err;
} finally {
  child.kill();
  await stopped;
  await rm(storage, { recursive: true, force: true });
}
