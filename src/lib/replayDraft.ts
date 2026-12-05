import { parseRunUrl, readGithubResponse, type RunReplay } from "./replay";
import { CACHE_MIGRATION, proposeCacheFix } from "./replayFix";

const shaPattern = /^[a-f0-9]{40}$/;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("GitHub returned an unexpected response.");
  return value as Record<string, unknown>;
}
function sha(value: unknown): string {
  if (typeof value !== "string" || !shaPattern.test(value)) throw new Error("GitHub returned an invalid object identifier.");
  return value;
}
function branchPath(name: string) { return name.split("/").map(encodeURIComponent).join("/"); }
export function draftEligible(replay: RunReplay): boolean {
  return replay.event === "push" && replay.headRepository.toLowerCase() === replay.source.repository.toLowerCase()
    && /^[a-zA-Z0-9][a-zA-Z0-9_.\/-]{0,179}$/.test(replay.branch) && !replay.branch.includes("..")
    && replay.branch.split("/").every(part => part && !part.startsWith(".") && !part.endsWith(".lock") && !part.endsWith("."));
}

async function gitBlobSha(content: string): Promise<string> {
  const encoder = new TextEncoder(), data = encoder.encode(content);
  const header = encoder.encode("blob " + data.byteLength + "\0");
  const bytes = new Uint8Array(header.length + data.length);
  bytes.set(header); bytes.set(data, header.length);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export class DraftHandoff extends Error {
  constructor(message: string, public compareUrl: string) { super(message); }
}

/** Create immutable Git objects first. Publish a new branch exactly once,
 * without moving a pre-existing reference, then open an explicitly draft PR. */
export async function openCacheDraft(replay: RunReplay, jobId: number, log: string, token: string,
  signal: AbortSignal, request: typeof fetch = fetch): Promise<string> {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname) || !draftEligible(replay)) {
    throw new Error("Draft creation requires localhost and a push from this repository.");
  }
  const fix = proposeCacheFix(replay, jobId, log);
  if (!fix || !replay.workflow || !token.trim()) throw new Error("A reviewed cache migration and separate write token are required.");
  const runUrl = "https://github.com/" + replay.source.repository + "/actions/runs/" + replay.source.runId;
  const { repository } = parseRunUrl(runUrl);
  const root = "https://api.github.com/repos/" + repository;
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
  async function api(path: string, payload?: object) {
    const response = await request(root + path, {
      method: payload ? "POST" : "GET", credentials: "omit", redirect: "error", cache: "no-store",
      referrerPolicy: "no-referrer", signal: timeout,
      headers: { Accept: "application/vnd.github+json", "Content-Type": "application/json", Authorization: "Bearer " + token },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    return object(JSON.parse(await readGithubResponse(response, 2_000_000)));
  }
  async function checkBase() {
    const ref = await api("/git/ref/heads/" + branchPath(replay.branch));
    if (ref.ref !== "refs/heads/" + replay.branch || object(ref.object).sha !== replay.sha) {
      throw new Error("The branch moved since this run. Import a run from its current commit.");
    }
  }
  await checkBase();
  const originalBlob = await gitBlobSha(replay.workflow);
  const commit = await api("/git/commits/" + sha(replay.sha));
  const baseTree = sha(object(commit.tree).sha);
  let tree = baseTree, mode = "";
  const segments = replay.path.split("/");
  for (const [index, segment] of segments.entries()) {
    const listing = await api("/git/trees/" + tree);
    if (listing.truncated || !Array.isArray(listing.tree)) throw new Error("The repository tree could not be verified.");
    const entry = listing.tree.map(object).find(row => row.path === segment);
    if (index === segments.length - 1) {
      if (entry?.type !== "blob" || entry.sha !== originalBlob || !["100644", "100755"].includes(String(entry.mode))) {
        throw new Error("The recorded workflow differs from the repository file. Re-import the current run.");
      }
      mode = String(entry.mode);
    } else {
      if (entry?.type !== "tree") throw new Error("The workflow directory could not be verified.");
      tree = sha(entry.sha);
    }
  }
  const updatedTree = sha((await api("/git/trees", { base_tree: baseTree, tree: [
    { path: replay.path, mode, type: "blob", content: fix.content },
  ] })).sha);
  const title = "Migrate retired " + fix.oldRef + " to cache v4";
  const updatedCommit = sha((await api("/git/commits", { message: title, tree: updatedTree, parents: [replay.sha] })).sha);
  await checkBase();
  const head = "vizu/cache-" + replay.source.runId + "-" + crypto.randomUUID();
  const compare = "https://github.com/" + repository + "/compare/" + encodeURIComponent(replay.branch) + "..." + encodeURIComponent(head);
  try {
    const created = await api("/git/refs", { ref: "refs/heads/" + head, sha: updatedCommit });
    if (created.ref !== "refs/heads/" + head || object(created.object).sha !== updatedCommit) throw new Error("Unable to verify the new branch.");
    await checkBase();
    const body = [
      "The recorded failed job reported that GitHub blocks the retired cache action. This one-line change uses the official cache v4.3.0 commit.",
      "Source run: " + runUrl + "/attempts/" + replay.attempt + ".",
      "Verified source commit: " + replay.sha + ".",
      "Review runner compatibility and run CI before merging. " + CACHE_MIGRATION,
    ].join("\n\n");
    const pr = await api("/pulls", { title, body, head, base: replay.branch, draft: true });
    if (pr.draft !== true || !Number.isSafeInteger(pr.number) || Number(pr.number) <= 0) throw new Error("GitHub did not confirm a draft PR.");
    return "https://github.com/" + repository + "/pull/" + pr.number;
  } catch (error) {
    // A write can succeed even when its response is lost. Leave the branch
    // untouched and direct the operator to inspect it before another attempt.
    throw new DraftHandoff((error instanceof Error ? error.message : "GitHub did not confirm the draft.")
      + " Inspect the proposed branch and pull requests before retrying.", compare);
  }
}
