import { createServer } from "node:http";
import { once } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configuredAiProvider } from "./provider";
import { explainFailure } from "./explain";
import { resetAiBudget } from "./budget";
import { analyzeRelease } from "../release/analysis";
import { releaseFixture } from "../release/fixtures";
import { generateReleaseWording } from "../release/generate";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); resetAiBudget(); });

describe("self-hosted AI", () => {
  it("uses the operator endpoint for both features and keeps cloud credentials out of the request", async () => {
    const analysis = analyzeRelease(releaseFixture(["feat: Add CSV export"]));
    const change = analysis.changes[0];
    const replies = [
      { summary: "Build failed", causes: [{ title: "Timeout", detail: "Build exceeded its limit", confidence: "high" }] },
      { changes: [{ id: change.id, technical: "CSV export added.", customer: "You can export CSV.", evidenceIds: change.evidence.map(e => e.id) }] },
    ];
    const seen: { path?: string; token?: string; payload: string }[] = [];
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = Buffer.concat(chunks).toString();
      seen.push({ path: req.url, token: req.headers.authorization, payload });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(replies.shift()) } }] }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address !== "object") throw Error("Expected a local TCP address");
      vi.stubEnv("VIZU_LOCAL_AI_URL", `http://127.0.0.1:${address.port}/v1/chat/completions`);
      vi.stubEnv("VIZU_LOCAL_AI_MODEL", "private-fixture");
      vi.stubEnv("VIZU_LOCAL_AI_TOKEN", "internal-model-test-token");
      vi.stubEnv("VIZU_TEAM_MODE", "1");
      vi.stubEnv("ANTHROPIC_API_KEY", "cloud-key-must-stay-local");
      expect((await explainFailure({ stepName: "test", exitCode: 1, stdout: "", stderr: "error" })).source).toBe("local");
      expect((await generateReleaseWording(analysis, true)).source).toBe("local");
      expect(seen).toHaveLength(2);
      for (const request of seen) {
        expect(request.path).toBe("/v1/chat/completions");
        expect(request.token).toBe("Bearer internal-model-test-token");
        expect(JSON.parse(request.payload)).toMatchObject({ model: "private-fixture", stream: false });
        expect(request.payload).not.toContain("cloud-key-must-stay-local");
        expect(request.payload).not.toContain("internal-model-test-token");
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    }
  });

  it("stays offline with incomplete local settings or a private team and an inherited cloud key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "unused-test-key");
    vi.stubEnv("VIZU_LOCAL_AI_URL", "");
    vi.stubEnv("VIZU_LOCAL_AI_MODEL", "");
    vi.stubEnv("VIZU_TEAM_MODE", "1");
    expect(configuredAiProvider()).toBeNull();
    vi.stubEnv("VIZU_TEAM_MODE", "0");
    vi.stubEnv("VIZU_LOCAL_AI_MODEL", "configured");
    expect(configuredAiProvider()).toBeNull();
    vi.stubEnv("VIZU_LOCAL_AI_URL", "file:///invalid");
    expect(configuredAiProvider()).toBeNull();
  });

  it("falls back to heuristics on a truncated local completion", async () => {
    vi.stubEnv("VIZU_LOCAL_AI_URL", "http://model.internal/v1/chat/completions");
    vi.stubEnv("VIZU_LOCAL_AI_MODEL", "fixture");
    const fetch = vi.fn(async () => Response.json({ choices: [{ finish_reason: "length", message: { content: "{}" } }] }));
    vi.stubGlobal("fetch", fetch);
    expect((await explainFailure({ stepName: "test", exitCode: 1, stdout: "", stderr: "error" })).source).toBe("heuristic");
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) }));
  });
});
