import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { CACHE_V4_SHA, proposeCacheFix } from "./replayFix";
import { DraftHandoff, openCacheDraft } from "./replayDraft";
import type { RunReplay } from "./replay";

const blocked = "2026-12-01T00:00:20.0000000Z ##[error]This request has been automatically failed because it uses a deprecated version of 'actions/cache: v2'. Learn more.";
const workflow = "name: CI\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: 'actions/cache@v2' # keep";
const base = "a".repeat(40), root = "b".repeat(40), gh = "c".repeat(40), dir = "d".repeat(40), updated = "e".repeat(40);
const replay: RunReplay = {
  source: { repository: "vizu/demo", runId: "99" }, attempt: 1, name: "CI", conclusion: "failure", sha: base,
  event: "push", branch: "main", headRepository: "vizu/demo", path: ".github/workflows/ci.yml", workflow,
  jobs: [{ id: 8, name: "build", status: "completed", conclusion: "failure", steps: [] }],
  totalJobs: 1, contexts: new Map([["build", { jobId: "build", matrix: {}, needs: [] }]]), warning: "",
};
afterEach(() => vi.unstubAllGlobals());

describe("cache migration diff", () => {
  it("changes precisely one parsed action reference and preserves quotes, comments, CRLF and missing final newline", () => {
    const original = workflow.replaceAll("\n", "\r\n");
    const fix = proposeCacheFix({ ...replay, workflow: original }, 8, blocked)!;
    expect(fix.line).toBe(6);
    expect(fix.content).toBe(original.replace("actions/cache@v2", "actions/cache@" + CACHE_V4_SHA));
    expect(fix.diff).toContain("@@ -3,4 +3,4 @@");
    expect(fix.diff.match(/\\ No newline at end of file/g)).toHaveLength(2);
  });
  it("declines warnings, ambiguous matches, wrong jobs and shell literals", () => {
    expect(proposeCacheFix(replay, 8, blocked.replace("##[error]", "##[warning]"))).toBeNull();
    expect(proposeCacheFix({ ...replay, workflow: workflow + "\n      - uses: actions/cache@v2\n" }, 8, blocked)).toBeNull();
    expect(proposeCacheFix({ ...replay, workflow: workflow.replace("build:", "other:") }, 8, blocked)).toBeNull();
    expect(proposeCacheFix({ ...replay, workflow: workflow.replace("      - uses:", "      - run: |\n          uses:") }, 8, blocked)).toBeNull();
  });
});

function github(options: { badBlob?: boolean; moveAtCheck?: number; failPull?: boolean } = {}) {
  vi.stubGlobal("window", { location: { hostname: "localhost" } });
  let checks = 0;
  const blob = createHash("sha1").update("blob " + Buffer.byteLength(workflow) + "\0").update(workflow).digest("hex");
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace("https://api.github.com/repos/vizu/demo", "");
    const payload = init?.body && JSON.parse(String(init.body));
    if (path === "/git/ref/heads/main") return Response.json({ ref: "refs/heads/main", object: { sha: ++checks === options.moveAtCheck ? updated : base } });
    if (path === "/git/commits/" + base) return Response.json({ tree: { sha: root } });
    if (path === "/git/trees/" + root) return Response.json({ tree: [{ path: ".github", type: "tree", sha: gh }] });
    if (path === "/git/trees/" + gh) return Response.json({ tree: [{ path: "workflows", type: "tree", sha: dir }] });
    if (path === "/git/trees/" + dir) return Response.json({ tree: [{ path: "ci.yml", type: "blob", mode: "100755", sha: options.badBlob ? updated : blob }] });
    if (path === "/git/trees" || path === "/git/commits") return Response.json({ sha: updated });
    if (path === "/git/refs") return Response.json({ ref: payload.ref, object: { sha: payload.sha } });
    if (path === "/pulls") return options.failPull ? new Response(null, { status: 403 }) : Response.json({ number: 17, draft: true });
    throw new Error("Unexpected GitHub request " + path);
  });
}
const signal = () => new AbortController().signal;
describe("human-reviewed draft PR", () => {
  it("preserves file mode and unrelated tree entries, creates a fresh ref, and opens only a draft", async () => {
    const request = github();
    expect(await openCacheDraft(replay, 8, blocked, "test-only", signal(), request)).toBe("https://github.com/vizu/demo/pull/17");
    const writes = request.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [String(url).split("/").pop(), JSON.parse(String(init?.body))]);
    expect(writes.map(([path]) => path)).toEqual(["trees", "commits", "refs", "pulls"]);
    expect(writes[0][1]).toEqual({ base_tree: root, tree: [{ mode: "100755", path: replay.path, type: "blob", content: workflow.replace("@v2", "@" + CACHE_V4_SHA) }] });
    expect(writes[1][1].parents).toEqual([base]);
    expect(writes[2][1].ref).toMatch(/^refs\/heads\/vizu\/cache-99-[a-f0-9-]+$/);
    expect(writes[3][1]).toMatchObject({ draft: true, base: "main" });
    expect(writes[3][1].body).not.toContain(blocked);
    expect(JSON.stringify(writes)).not.toContain("test-only");
  });
  it("requires an unchanged branch and original blob and never tries to overwrite existing refs", async () => {
    for (const options of [{ moveAtCheck: 1 }, { badBlob: true }, { moveAtCheck: 2 }]) {
      const request = github(options);
      await expect(openCacheDraft(replay, 8, blocked, "test", signal(), request)).rejects.toThrow();
      expect(request.mock.calls.some(([url]) => String(url).endsWith("/git/refs") || String(url).endsWith("/pulls"))).toBe(false);
    }
  });
  it("returns a recovery link after a partial write without force-updating, auto-merging or deleting anything", async () => {
    for (const options of [{ failPull: true }, { moveAtCheck: 3 }]) {
      const request = github(options);
      await expect(openCacheDraft(replay, 8, blocked, "test", signal(), request)).rejects.toBeInstanceOf(DraftHandoff);
      expect(request.mock.calls.every(([, init]) => ["POST", "GET"].includes(String(init?.method)))).toBe(true);
    }
  });
  it("refuses hosted, fork and non-push writes before any API request", async () => {
    const request = github();
    for (const info of [{ ...replay, event: "pull_request" }, { ...replay, headRepository: "other/fork" }]) {
      await expect(openCacheDraft(info, 8, blocked, "test", signal(), request)).rejects.toThrow("localhost");
    }
    vi.stubGlobal("window", { location: { hostname: "example.org" } });
    await expect(openCacheDraft(replay, 8, blocked, "test", signal(), request)).rejects.toThrow("localhost");
    expect(request).not.toHaveBeenCalled();
  });
});
