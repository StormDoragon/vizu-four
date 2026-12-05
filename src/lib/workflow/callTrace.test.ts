import { expect, it } from "vitest";
import { controlStep, createSession, setMockOutputs } from "../engine/session";
import { parseWorkflow } from "./parser";
import { traceCalls } from "./callTrace";

const entry = ".github/workflows/main.yml";
const target = ".github/workflows/check.yml";
const caller = `jobs:
  check:
    uses: ./${target}
    with: {branch: "\${{ github.ref }}"}
    secrets: {token: private-example}
  publish:
    needs: check
    if: needs.check.outputs.result == 'ready'
    steps: [{uses: example/mock@v1}]
`;
const callee = `on:
  workflow_call:
    inputs: {branch: {required: true, type: string}}
    secrets: {token: {required: true}}
    outputs: {result: {value: '\${{ jobs.test.outputs.result }}'}}
jobs:
  test:
    runs-on: ubuntu-latest
    outputs: {result: '\${{ steps.check.outputs.result }}'}
    steps:
      - id: check
        uses: ./.github/actions/check
        with: {branch: '\${{ inputs.branch }}'}
`;

it("walks caller → callee → composite, including declarations and repository-root-relative references", async () => {
  const manifest = `name: check
inputs: {branch: {required: true}}
outputs: {result: {value: '\${{ steps.first.outputs.result }}'}}
runs:
  using: composite
  steps: [{id: first, name: Inspect, shell: bash, run: private-script}]`;
  const files = new Map([[entry, caller], [target, callee], [".github/actions/check/action.yaml", manifest]]);
  const trace = await traceCalls(entry, async path => files.get(path));
  expect(trace.map(row => row.kind)).toEqual(["Workflow","Job","Workflow","Job","Composite","Step","Job","Action"]);
  expect(trace[2].bindings).toEqual(["Input branch ← github.ref", "Secret token ← mapped by caller", "Output result ← jobs.test.outputs.result"]);
  expect(trace[4].bindings).toEqual(["Input branch ← inputs.branch", "Output result ← steps.first.outputs.result"]);
  expect(trace[5].label).toBe("Inspect");
  expect(trace[5].source).toBe(".github/actions/check/action.yaml");
  expect(JSON.stringify(trace)).not.toMatch(/private-example|private-script/);
});

it("shows unresolved references, cycles and invalid triggers without requesting remote sources", async () => {
  const loop = `on: workflow_call\njobs:\n  again: {uses: ./${target}}`;
  const files = new Map([[entry, caller], [target, loop]]);
  const paths: string[] = [];
  const load = async (path: string) => { paths.push(path); return files.get(path); };
  expect((await traceCalls(entry, load)).some(row => row.note?.includes("Circular reference"))).toBe(true);
  expect(paths).toEqual([entry, target]);
  files.delete(target);
  expect((await traceCalls(entry, load)).some(row => row.note?.includes("Missing workflow"))).toBe(true);
  files.set(target, "on: push\njobs: {normal: {steps: [{run: print}]}}");
  expect((await traceCalls(entry, load)).some(row => row.note?.includes("workflow_call trigger"))).toBe(true);
});

it("resolves a composite at the repository root", async () => {
  const files = new Map([
    [entry, "jobs: {test: {steps: [{uses: ./}]}}"],
    ["action.yml", "runs: {using: composite, steps: [{name: Root action step, run: print}]}"],
  ]);
  const trace = await traceCalls(entry, async path => files.get(path));
  expect(trace.at(-1)).toMatchObject({kind: "Step", label: "Root action step", source: "action.yml"});
});

it("requires an explicit reusable call result and makes mocked callee outputs available to needs", async () => {
  const parsed = parseWorkflow(caller);
  const start = () => createSession({ workflow: parsed.workflow!, ownerId: "test", workspaceDir: "." });
  const session = start();
  const pending = session.lanes["check::default"];
  expect(pending.status).toBe("ready");
  const missing = await controlStep(session, pending.id);
  expect(missing.outcome).toBe("failure");
  expect(missing.simulationNote).toContain("needs a mock");
  const mocked = start();
  setMockOutputs(mocked, "check", "workflow-call", { outputs: { result: "ready" } });
  await controlStep(mocked, pending.id);
  expect(mocked.lanes["check::default"].outputs).toEqual({result:"ready"});
  expect(mocked.lanes["publish::default"].status).toBe("ready");
  const emptyResult = start();
  setMockOutputs(emptyResult, "check", "workflow-call", { outputs: {} });
  expect((await controlStep(emptyResult, pending.id)).outcome).toBe("success");
});
