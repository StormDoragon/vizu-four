import { breakpointKey } from "@/lib/engine/types";
import type { WorkflowFile } from "./types";

/** A saved breakpoint identifies an existing step, never a free-form context value. */
export function parseBreakpointSelection(workflow: WorkflowFile, input: unknown): string[] | null {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 128) return null;
  if (!input.every(key => typeof key === "string" && key.length > 0 && key.length <= 512)) return null;
  const pending = new Set<string>(input);
  if (pending.size !== input.length) return null;
  if (pending.size) {
    for (const job of Object.values(workflow.jobs)) {
      for (const step of job.steps) pending.delete(breakpointKey(job.id, step.key));
    }
  }
  return pending.size ? null : [...input];
}
