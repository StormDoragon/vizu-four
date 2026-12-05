import assert from "node:assert/strict";
import test from "node:test";
import { openBridge, selectedSteps, stepLocations } from "./bridge.mjs";

const workflow = ["jobs:", "  test:", "    steps:", "      - name: compile", "        run: |",
  "          first", "          second", "      - id: publish", "        run: done", "  docs:",
  "    steps: [{ run: docs }]", ""].join("\r\n");

test("gutter positions resolve multiline, named, inline and unmarked steps across jobs", () => {
  const locations = stepLocations(workflow);
  assert.deepEqual(selectedSteps(locations, [0, 3, 5, 6, 8, 10]), [
    { jobId: "test", stepKey: "step-0" }, { jobId: "test", stepKey: "publish" },
    { jobId: "docs", stepKey: "step-0" },
  ]);
  assert.deepEqual(selectedSteps(locations, [0, 1, 2, 9]), []);
});

test("local handoff serves the current snapshot and streams marker changes only to the configured app", async (t) => {
  const origin = "http://127.0.0.1:3000";
  let markers = { breakpoints: [] };
  const bridge = await openBridge(origin, { workflowYaml: workflow, sourcePath: "ci.yml" }, () => markers);
  t.after(() => bridge.dispose());
  const [port, key] = new URL(bridge.url).hash.slice(1).split(".");
  assert.equal(new URL(bridge.url).search, "");
  const base = `http://127.0.0.1:${port}/${key}`;
  const denied = await fetch(base + "/workflow", { headers: { Origin: "https://example.org" } });
  assert.equal(denied.status, 404);
  assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
  const options = { headers: { Origin: origin } };
  const snapshot = await fetch(base + "/workflow", options);
  assert.deepEqual(await snapshot.json(), { workflowYaml: workflow, sourcePath: "ci.yml", breakpoints: [] });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const changes = await fetch(base + "/breakpoints", { ...options, signal: controller.signal });
  const reader = changes.body.getReader();
  const read = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
  assert.deepEqual(await read(), markers);
  markers = { breakpoints: [{ jobId: "test", stepKey: "publish" }] };
  bridge.publish();
  assert.deepEqual(await read(), markers);
  markers = { changed: true };
  bridge.publish();
  assert.deepEqual(await read(), markers);
});
