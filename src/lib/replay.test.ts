import { describe, expect, it, vi } from "vitest";
import { firstFailedStep, importRun, loadJobLog, parseRunUrl } from "./replay";

const url = "https://github.com/vizu/example/actions/runs/123";
const run = { id: 123, name: "CI", run_attempt: 2, status: "completed", repository: { full_name: "vizu/example" },
  head_sha: "a".repeat(40), path: ".github/workflows/build.yml", event: "push", head_branch: "main", conclusion: "failure" };
const jobs = { total_count: 2, jobs: [
  { id: 456, name: "Build 20 (production)", steps: [{ number: 2, name: "Install", conclusion: "failure", status: "completed" }] },
  { id: 457, name: "finish", steps: [] },
] };
const workflow = [
  "jobs:", "  build:", "    name: Build ${{ matrix.node }}${{ matrix.suite == 'full' && ' (production)' || '' }}",
  "    runs-on: ubuntu-latest", "    strategy:", "      matrix:", "        include:",
  "          - {node: 20, suite: full}", "          - {node: 22, suite: slim}", "    steps: []",
  "  finish:", "    needs: build", "    runs-on: ubuntu-latest", "    steps: []",
].join("\n");
function responses(...items: Response[]) {
  return vi.fn(async (url: string, init: RequestInit) => {
    const next = items.shift();
    if (!next || init.method && init.method !== "GET") throw new Error("Unexpected GitHub request to " + url);
    return next;
  });
}

describe("GitHub run replay", () => {
  it("locates the earliest failed step across parallel jobs by completion time", async () => {
    const rows = ["2026-06-02T12:01:00Z", "2026-06-02T12:00:30Z"].map((completed_at, index) => ({
      id: 10 + index, name: "parallel-" + index, steps: [{ number: 1, name: "Test", conclusion: "failure", completed_at }],
    }));
    const replay = await importRun(url, "", undefined, responses(Response.json(run), Response.json({ total_count: 2, jobs: rows }), new Response(workflow)));
    expect(firstFailedStep(replay.jobs)).toMatchObject({ job: 1, step: 0 });
  });
  it("pins the reported attempt, fetches workflow at the head SHA and retains recorded step numbers", async () => {
    const fetcher = responses(Response.json(run), Response.json(jobs), new Response(workflow));
    const replay = await importRun(url, "test-token", undefined, fetcher);
    expect(fetcher.mock.calls.map(([target]) => target)).toEqual([
      "https://api.github.com/repos/vizu/example/actions/runs/123",
      "https://api.github.com/repos/vizu/example/actions/runs/123/attempts/2/jobs?per_page=100",
      "https://api.github.com/repos/vizu/example/contents/.github/workflows/build.yml?ref=" + run.head_sha,
    ]);
    for (const [, init] of fetcher.mock.calls) {
      expect(init.redirect).toBe("error");
      expect(init.credentials).toBe("omit");
      expect(init.headers).toHaveProperty("Authorization", "Bearer test-token");
    }
    expect(replay.jobs[0].steps[0]).toMatchObject({ number: 2, name: "Install", conclusion: "failure" });
    expect(replay.contexts.get("Build 20 (production)")?.matrix).toEqual({ node: 20, suite: "full" });
    expect(replay.contexts.get("finish")?.needs).toEqual(["build"]);
    expect(JSON.stringify(replay)).not.toContain("test-token");
  });
  it("preserves recorded jobs when workflow has expired and scopes optional log reads to those jobs", async () => {
    const fetcher = responses(Response.json(run), Response.json(jobs), new Response(null, { status: 404 }));
    const replay = await importRun(url + "/attempts/2", "", undefined, fetcher);
    expect(fetcher.mock.calls[0][0]).toMatch(/attempts\/2$/);
    expect(replay.warning).toMatch(/unavailable/);
    const log = responses(new Response("recorded text"));
    const signal = new AbortController().signal;
    await expect(loadJobLog(replay, 999, "", signal, log)).rejects.toThrow("Select a job");
    expect(await loadJobLog(replay, 456, "", signal, log)).toBe("recorded text");
    expect(log.mock.calls[0][0]).toBe("https://api.github.com/repos/vizu/example/actions/jobs/456/logs");
  });
  it("declines ambiguous matrix matches and rejects oversized data before parsing it", async () => {
    const ambiguous = workflow.replace("node: 22, suite: slim", "node: 20, suite: slim");
    const replay = await importRun(url, "", undefined, responses(Response.json(run), Response.json(jobs), new Response(ambiguous)));
    expect(replay.contexts.get("Build 20 (production)")).toBeNull();
    const large = new Response("a".repeat(257_000));
    await expect(importRun(url, "", undefined, responses(large))).rejects.toThrow("size limit");
  });
  it("requires a completed matching run from an exact GitHub host", async () => {
    expect(() => parseRunUrl(url.replace("github.com", "github.com.example.org"))).toThrow("github.com");
    expect(() => parseRunUrl(url.replace("github.com", "user:password@github.com"))).toThrow("github.com");
    await expect(importRun(url, "", undefined, responses(Response.json({ ...run, id: 789 })))).rejects.toThrow("different run");
    await expect(importRun(url, "", undefined, responses(Response.json({ ...run, status: "queued" })))).rejects.toThrow("completed run");
  });
});
