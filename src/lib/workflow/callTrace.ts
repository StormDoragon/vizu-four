import yaml from "js-yaml";
import { buildJobGraph } from "./graph";
import { assertBoundedYamlStructure, parseWorkflow } from "./parser";
import type { WorkflowFile } from "./types";

export interface TraceItem {
  kind: "Workflow" | "Job" | "Composite" | "Action" | "Step";
  label: string;
  source: string;
  depth: number;
  bindings: string[];
  note?: string;
}

type Mapping = Record<string, unknown>;
const mapping = (value: unknown): Mapping =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Mapping : {};

export const isWorkflowPath = (path: string) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(path);
const MAX_ITEMS = 1_000;
const MAX_LEVELS = 10;
export const MAX_SOURCE_BYTES = 1_000_000;

/** Show wiring without rendering literal inputs, secret values or shell bodies. */
function sourceLabel(value: unknown): string {
  if (typeof value !== "string") return "literal";
  const expression = /^\s*\$\{\{\s*((?:inputs|needs|steps|jobs|vars|secrets|github|matrix|env)(?:\.[\w-]+)+)\s*\}\}\s*$/.exec(value);
  if (expression) return expression[1].startsWith("secrets.") ? "secret binding" : expression[1];
  return value.includes("${{") ? "expression" : "literal";
}

function interfaceBindings(
  declarations: Mapping, supplied: Mapping, passedSecrets?: string[] | "inherit",
): string[] {
  const lines: string[] = [];
  const inputs = mapping(declarations.inputs);
  for (const name of new Set([...Object.keys(inputs), ...Object.keys(supplied)])) {
    const spec = mapping(inputs[name]);
    const from = Object.hasOwn(supplied, name) ? sourceLabel(supplied[name]) :
      Object.hasOwn(spec, "default") ? "default" : spec.required ? "required, missing" : "unspecified";
    lines.push(`Input ${name} ← ${from}${Object.hasOwn(inputs, name) ? "" : " (undeclared)"}`);
  }
  const secrets = mapping(declarations.secrets);
  if (passedSecrets === "inherit") lines.push("Secrets inherited from caller");
  const passed = new Set(Array.isArray(passedSecrets) ? passedSecrets : []);
  for (const name of new Set([...Object.keys(secrets), ...passed])) {
    const from = passedSecrets === "inherit" ? "inherited if available" :
      passed.has(name) ? "mapped by caller" : mapping(secrets[name]).required ? "required, missing" : "unspecified";
    lines.push(`Secret ${name} ← ${from}`);
  }
  for (const [name, spec] of Object.entries(mapping(declarations.outputs))) {
    lines.push(`Output ${name} ← ${sourceLabel(mapping(spec).value)}`);
  }
  return lines;
}

/** Resolve repository-root-relative references using only user-selected files. */
function localPath(reference: string): string | undefined {
  if (!reference.startsWith("./")) return undefined;
  const parts = reference.slice(2).split("/").filter(part => part && part !== ".");
  if (parts.includes("..") || parts.some(part => part.includes("\\"))) return undefined;
  return parts.join("/");
}

type SourceLoader = (path: string) => Promise<string | undefined>;

export async function traceCalls(entry: string, load: SourceLoader): Promise<TraceItem[]> {
  const items: TraceItem[] = [];
  const workflows = new Map<string, WorkflowFile>();
  const manifests = new Map<string, Mapping>();
  const sources = new Map<string, string | undefined>();
  let loadedChars = 0;
  let bindingCount = 0;

  function bind(row: TraceItem, lines: string[]) {
    bindingCount += lines.length;
    if (bindingCount > 10_000) throw new Error("This call tree exceeds 10,000 bindings. Choose a smaller entry workflow.");
    row.bindings = lines;
  }

  async function source(path: string) {
    if (sources.has(path)) return sources.get(path);
    const value = await load(path);
    if (value !== undefined) {
      loadedChars += value.length;
      if (value.length > MAX_SOURCE_BYTES || loadedChars > 4_000_000)
        throw new Error("Referenced YAML exceeds the local inspection limit (1 MB per file, 4 MB total).");
    }
    sources.set(path, value);
    return value;
  }

  function add(kind: TraceItem["kind"], label: string, path: string, depth: number): TraceItem {
    if (items.length >= MAX_ITEMS) throw new Error(`The trace exceeds ${MAX_ITEMS} units. Choose a smaller entry workflow.`);
    const row: TraceItem = { kind, label, source: path, depth, bindings: [] };
    items.push(row);
    return row;
  }

  function canExpand(row: TraceItem, path: string, stack: string[]) {
    if (stack.includes(path)) row.note = `Circular reference to ${path}.`;
    else if (stack.length >= MAX_LEVELS) row.note = `Inspection stopped at ${MAX_LEVELS} nested files.`;
    return !row.note;
  }

  async function action(reference: string, title: string, supplied: Mapping, parent: string, depth: number, stack: string[]) {
    const row = add("Action", title, parent, depth);
    const dir = localPath(reference);
    if (dir === undefined) { row.note = `External or unsupported action reference: ${reference}`; return; }
    const prefix = dir ? dir + "/" : "";
    let path = prefix + "action.yml";
    let text = await source(path);
    if (text === undefined) { path = prefix + "action.yaml"; text = await source(path); }
    if (text === undefined) { row.note = `Missing ${prefix}action.yml or action.yaml.`; return; }
    row.source = path;
    if (!canExpand(row, path, stack)) return;
    let doc = manifests.get(path);
    if (!doc) {
      try {
        const parsed = yaml.load(text);
        assertBoundedYamlStructure(parsed);
        doc = mapping(parsed);
      } catch {
        row.note = "Invalid or oversized action manifest.";
        return;
      }
      manifests.set(path, doc);
    }
    const runs = mapping(doc.runs);
    if (runs.using !== "composite") { row.note = `Action runtime: ${typeof runs.using === "string" ? runs.using : "unknown"}.`; return; }
    row.kind = "Composite";
    bind(row, interfaceBindings(doc, supplied));
    if (!Array.isArray(runs.steps)) { row.note = "Composite manifest has no steps list."; return; }
    for (const [index, child] of runs.steps.entries()) {
      const step = mapping(child);
      const label = typeof step.name === "string" ? step.name : typeof step.id === "string" ? step.id : `Step ${index + 1}`;
      if (typeof step.uses === "string") await action(step.uses, label, mapping(step.with), path, depth + 1, [...stack, path]);
      else add("Step", label, path, depth + 1);
    }
  }

  async function workflow(path: string, supplied: Mapping, secrets: string[] | "inherit" | undefined, depth: number, stack: string[]) {
    const row = add("Workflow", path, path, depth);
    if (!canExpand(row, path, stack)) return;
    const text = await source(path);
    if (text === undefined) { row.note = `Missing workflow file ${path}.`; return; }
    let parsed = workflows.get(path);
    if (!parsed) {
      const result = parseWorkflow(text, path);
      const error = result.issues.find(issue => issue.severity === "error");
      if (!result.workflow || error) { row.note = error?.message.split("\n")[0] ?? "Invalid workflow."; return; }
      parsed = result.workflow;
      workflows.set(path, parsed);
    }
    row.label = parsed.name || path.split("/").at(-1)!;
    if (stack.length) {
      const on = parsed.on;
      const trigger = mapping(on);
      if (!(on === "workflow_call" || (Array.isArray(on) && on.includes("workflow_call")) || Object.hasOwn(trigger, "workflow_call"))) {
        row.note = "The referenced file does not declare a workflow_call trigger.";
        return;
      }
      bind(row, interfaceBindings(mapping(trigger.workflow_call), supplied, secrets));
    }
    if (Object.keys(parsed.jobs).length > MAX_ITEMS) throw new Error("This workflow has too many jobs to inspect.");
    const graph = buildJobGraph(parsed);
    if (graph.cycles.length) row.note = `Blocked by a needs cycle: ${graph.cycles.flat().join(", ")}.`;
    const ancestors = [...stack, path];
    for (const jobId of graph.levels.flat()) {
      const job = parsed.jobs[jobId];
      const jobRow = add("Job", job.name ?? job.id, path, depth + 1);
      const lines = job.needs.length ? [`Needs ${job.needs.join(", ")}`] : [];
      for (const [name, value] of Object.entries(job.outputs ?? {})) lines.push(`Output ${name} ← ${sourceLabel(value)}`);
      bind(jobRow, lines);
      if (job.uses) {
        const target = localPath(job.uses);
        if (target && isWorkflowPath(target)) await workflow(target, mapping(job.steps[0]?.with), job.callSecrets, depth + 2, ancestors);
        else jobRow.note = `External or unsupported workflow reference: ${job.uses}`;
      } else {
        for (const step of job.steps) {
          const label = step.name ?? step.id ?? (step.uses || `Step ${step.index + 1}`);
          if (step.uses) await action(step.uses, label, mapping(step.with), path, depth + 2, ancestors);
          else add("Step", label, path, depth + 2);
        }
      }
    }
  }
  await workflow(entry, {}, undefined, 0, []);
  return items;
}
