import { parseWorkflow } from "./workflow/parser";
import type { RunReplay } from "./replay";

// actions/cache v4.3.0, which uses GitHub's replacement cache service.
export const CACHE_V4_SHA = "0057852bfaa89a56745cba8c7296529d2fc39830";
export const CACHE_MIGRATION = "https://github.com/actions/cache/discussions/1510";
export interface ReplayFix { oldRef: string; newRef: string; line: number; content: string; diff: string }

function oneLineDiff(path: string, lines: string[], index: number, replacement: string, finalLf: boolean) {
  const first = Math.max(0, index - 3);
  const end = Math.min(lines.length, index + 4);
  const patch = ["--- a/" + path, "+++ b/" + path,
    "@@ -" + (first + 1) + "," + (end - first) + " +" + (first + 1) + "," + (end - first) + " @@"];
  const add = (s: string, i: number) => {
    patch.push(s);
    if (!finalLf && i === lines.length - 1) patch.push("\\ No newline at end of file");
  };
  for (let i = first; i < end; ++i) {
    if (i === index) { add("-" + lines[i], i); add("+" + replacement, i); }
    else add(" " + lines[i], i);
  }
  return patch.join("\n") + "\n";
}

export function proposeCacheFix(replay: RunReplay, jobId: number, log: string): ReplayFix | null {
  const job = replay.jobs.find(row => row.id === jobId);
  if (job?.conclusion !== "failure" || !replay.workflow || !/^\.github\/workflows\/[a-z\d_.-]+\.ya?ml$/i.test(replay.path)) return null;
  const sourceJob = replay.contexts.get(job.name)?.jobId;
  if (!sourceJob) return null;
  // Match the runner's explicit block, rather than inferring a migration from
  // warnings, cache misses, or a reference mentioned in arbitrary build output.
  const versions = new Set<string>();
  for (const line of log.split("\n")) {
    const match = /^(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+)?##\[error\]This request has been automatically failed because it uses a deprecated version of [\x60']actions\/cache[:@]\s*(v[12])[\x60']\./i.exec(line);
    if (match) versions.add(match[1].toLowerCase());
  }
  if (versions.size !== 1) return null;
  const oldRef = "actions/cache@" + [...versions][0];
  const newRef = "actions/cache@" + CACHE_V4_SHA;
  const previous = parseWorkflow(replay.workflow);
  if (!previous.workflow || previous.issues.some(issue => issue.severity === "error")) return null;
  const steps = previous.workflow.jobs[sourceJob]?.steps ?? [];
  const matchedSteps = steps.filter(step => step.uses === oldRef);
  if (matchedSteps.length !== 1) return null;
  const lines = replay.workflow.split("\n");
  const finalLf = lines[lines.length - 1] === "";
  if (finalLf) lines.pop();
  const matchingLines = lines.flatMap((line, index) => {
    const ref = /^[ ]*(?:-[ ]+)?uses:[ ]*(["']?)(actions\/cache@v[12])\1(?:[ \t]+#[^\r]*)?[ \t]*\r?$/.exec(line);
    return ref?.[2] === oldRef ? [index] : [];
  });
  if (matchingLines.length !== 1) return null;
  const index = matchingLines[0];
  const replacement = lines[index].replace(oldRef, newRef);
  const diff = oneLineDiff(replay.path, lines, index, replacement, finalLf);
  lines[index] = replacement;
  const content = lines.join("\n") + (finalLf ? "\n" : "");
  const changed = parseWorkflow(content).workflow?.jobs[sourceJob]?.steps[matchedSteps[0].index];
  if (changed?.uses !== newRef) return null;
  return { oldRef, newRef, line: index + 1, content, diff };
}
