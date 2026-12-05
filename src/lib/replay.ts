import { parseWorkflow } from "./workflow/parser";
import { expandMatrix, type MatrixCombo } from "./workflow/matrix";

interface RunSource { repository: string; runId: string; attempt?: number }
interface RecordedStep {
  number: number; name: string; status: string; conclusion: string | null;
  startedAt: string; completedAt: string;
}
interface RecordedJob {
  id: number; name: string; status: string; conclusion: string | null; steps: RecordedStep[];
}
interface ApproximateJob { jobId: string; matrix: MatrixCombo; needs: string[] }
export interface RunReplay {
  source: RunSource; attempt: number; name: string; conclusion: string; sha: string;
  event: string; branch: string; headRepository: string; path: string; workflow: string | null;
  jobs: RecordedJob[]; totalJobs: number; contexts: Map<string, ApproximateJob | null>; warning: string;
}

export function parseRunUrl(value: string): RunSource {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("Paste a GitHub Actions run URL."); }
  const match = /^\/([a-z\d][a-z\d-]{0,38})\/([a-z\d_.-]{1,100})\/actions\/runs\/([1-9]\d{0,18})(?:\/attempts\/([1-9]\d{0,8}))?\/?$/i.exec(url.pathname);
  if (url.origin !== "https://github.com" || url.username || url.password || !match
    || match[2] === "." || match[2] === "..") throw new Error("Use a github.com/owner/repo/actions/runs/123 URL.");
  return { repository: match[1] + "/" + match[2], runId: match[3], attempt: match[4] ? Number(match[4]) : undefined };
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("GitHub returned incomplete run data.");
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 500): string { return typeof value === "string" ? value.slice(0, max) : ""; }
function id(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new Error("GitHub returned an invalid identifier.");
  return value;
}

export async function readGithubResponse(response: Response, limit: number): Promise<string> {
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 403 || response.status === 429) throw new Error("GitHub denied access or reached its API limit.");
    if (response.status === 404) throw new Error("GitHub could not find this item with the current access.");
    throw new Error("GitHub returned HTTP " + response.status + ".");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("GitHub returned an empty response.");
  const decoder = new TextDecoder();
  let result = "", size = 0;
  try {
    if (Number(response.headers.get("content-length")) > limit) throw new Error("This GitHub response exceeds the replay size limit.");
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return result + decoder.decode();
      size += value.byteLength;
      if (size > limit) throw new Error("This GitHub response exceeds the replay size limit.");
      result += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

type Requester = (url: string, init: RequestInit) => Promise<Response>;
function githubReader(source: RunSource, token: string, signal: AbortSignal, request: Requester) {
  return async (path: string, limit: number, raw = false, log = false) => {
    const headers: Record<string, string> = { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json" };
    if (token) headers.Authorization = "Bearer " + token;
    const response = await request("https://api.github.com/repos/" + source.repository + path, {
      headers, signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
      // GitHub's job-log endpoint redirects to a short-lived download. Browsers
      // strip Authorization on a cross-origin redirect. All other paths stay fixed.
      redirect: log ? "follow" : "error",
    });
    return readGithubResponse(response, limit);
  };
}

function parseJob(value: unknown): RecordedJob {
  const job = object(value);
  if (!Array.isArray(job.steps) && job.steps != null) throw new Error("GitHub returned unreadable job steps.");
  return {
    id: id(job.id), name: text(job.name), status: text(job.status), conclusion: text(job.conclusion) || null,
    steps: (job.steps ?? []).map((value: unknown) => {
      const step = object(value);
      return { number: id(step.number), name: text(step.name), status: text(step.status), conclusion: text(step.conclusion) || null,
        startedAt: text(step.started_at, 40), completedAt: text(step.completed_at, 40) };
    }),
  };
}

/** Parallel jobs can finish in a different order from the API's jobs list. */
export function firstFailedStep(jobs: RecordedJob[]) {
  let first: { job: number; step: number; time: number } | null = null;
  for (const [job, row] of jobs.entries()) {
    for (const [step, item] of row.steps.entries()) {
      if (item.conclusion !== "failure") continue;
      const completed = Date.parse(item.completedAt);
      const time = Number.isFinite(completed) ? completed : Infinity;
      if (!first || time < first.time) first = { job, step, time };
    }
  }
  return first;
}

function collectContexts(source: string, observed: Set<string>): Map<string, ApproximateJob | null> {
  const result = new Map<string, ApproximateJob | null>();
  const { workflow } = parseWorkflow(source);
  for (const job of Object.values(workflow?.jobs ?? {})) {
    let combos: MatrixCombo[];
    try { combos = job.strategy?.matrix ? expandMatrix(job.strategy.matrix) : [{}]; } catch { continue; }
    for (const matrix of combos) {
      const title = job.name || job.id;
      const values = Object.values(matrix);
      const template = title.includes("${{");
      const label = template ? title.replace(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/gi, (original, key: string) =>
        Object.hasOwn(matrix, key) ? String(matrix[key]) : original)
        : values.length ? title + " (" + values.map(String).join(", ") + ")" : title;
      let matches: Iterable<string> = observed.has(label) ? [label] : [];
      const unresolved = label.indexOf("${{");
      // A trailing dynamic suffix can still leave a distinctive matrix prefix
      // ("Node 20 (production build)"). Never choose between competing lanes.
      if (unresolved > 0 && label !== title) {
        const prefix = label.slice(0, unresolved);
        matches = [...observed].filter(name => name.startsWith(prefix)
          && (name === prefix || !/[\w-]/.test(name[prefix.length])));
      }
      for (const name of matches) {
        result.set(name, result.has(name) ? null : { jobId: job.id, matrix, needs: job.needs });
      }
    }
  }
  return result;
}

export async function importRun(value: string, token = "", signal = new AbortController().signal, request: Requester = fetch): Promise<RunReplay> {
  const source = parseRunUrl(value);
  const get = githubReader(source, token, AbortSignal.any([signal, AbortSignal.timeout(20_000)]), request);
  const base = "/actions/runs/" + source.runId;
  const run = object(JSON.parse(await get(base + (source.attempt ? "/attempts/" + source.attempt : ""), 256_000)));
  const attempt = id(run.run_attempt);
  if (String(run.id) !== source.runId || (source.attempt && source.attempt !== attempt)
    || text(object(run.repository).full_name).toLowerCase() !== source.repository.toLowerCase()) {
    throw new Error("GitHub returned a different run or attempt.");
  }
  if (run.status !== "completed") throw new Error("Choose a completed run so every recorded outcome is stable.");
  const sha = text(run.head_sha);
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("The run has no usable head commit.");
  const listing = object(JSON.parse(await get(base + "/attempts/" + attempt + "/jobs?per_page=100", 2_000_000)));
  if (!Array.isArray(listing.jobs) || !Number.isSafeInteger(listing.total_count) || Number(listing.total_count) < listing.jobs.length
    || listing.jobs.length > 100) throw new Error("GitHub returned an invalid jobs list.");
  const jobs = listing.jobs.map(parseJob);
  const path = text(run.path);
  let workflow: string | null = null;
  let warning = "";
  let contexts = new Map<string, ApproximateJob | null>();
  if (/^\.github\/workflows\/[^/\\@?#%\x00-\x1f]+\.ya?ml$/i.test(path)) {
    try {
      workflow = await get("/contents/" + path.split("/").map(encodeURIComponent).join("/") + "?ref=" + sha, 250_000, true);
      contexts = collectContexts(workflow, new Set(jobs.map(job => job.name)));
    } catch (err) {
      if (signal.aborted) throw err;
      warning = "Workflow context is unavailable at the recorded head commit.";
    }
  } else warning = "This workflow path cannot be resolved at the recorded head commit.";
  return {
    source, attempt, name: text(run.name) || "Workflow run", conclusion: text(run.conclusion),
    sha, event: text(run.event), branch: text(run.head_branch),
    headRepository: run.head_repository ? text(object(run.head_repository).full_name) : "",
    path, workflow, warning,
    jobs, totalJobs: Number(listing.total_count), contexts,
  };
}

export async function loadJobLog(replay: RunReplay, jobId: number, token: string, signal: AbortSignal, request: Requester = fetch): Promise<string> {
  if (!replay.jobs.some(job => job.id === jobId)) throw new Error("Select a job from this imported run.");
  const read = githubReader(replay.source, token, AbortSignal.any([signal, AbortSignal.timeout(15_000)]), request);
  return read("/actions/jobs/" + jobId + "/logs", 512_000, false, true);
}
