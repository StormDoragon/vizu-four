import { beforeEach, describe, expect, it, vi } from "vitest";
import { editorEndpoint, mirrorMarkers } from "./editorBridge";
import { setBreakpoint } from "./apiClient";

vi.mock("./apiClient", () => ({ setBreakpoint: vi.fn() }));
const origin = "http://127.0.0.1";
const nonce = "a".repeat(48);
const visit = { jobId: "compile", stepKey: "visit" };
const check = { jobId: "compile", stepKey: "check" };
beforeEach(() => {
  vi.mocked(setBreakpoint).mockReset().mockResolvedValue({ session: { breakpoints: [] } } as unknown as Awaited<ReturnType<typeof setBreakpoint>>);
});
describe("editor connections", () => {
  it("accepts a loopback port and full random key only", () => {
    expect(editorEndpoint(`#4000.${nonce}`)).toBe(`${origin}:4000/${nonce}`);
    for (const value of ["", `#65536.${nonce}`, `#0.${nonce}`, `#example.org/1000.${nonce}`, "#3000.bad"]) {
      expect(editorEndpoint(value)).toBeNull();
    }
  });
  it("adds, removes and deduplicates editor-owned markers", async () => {
    const applied = new Map();
    const update = vi.fn();
    await mirrorMarkers("id", applied, [visit, visit, check], update);
    await mirrorMarkers("id", applied, [check], update);
    await mirrorMarkers("id", applied, [check], update);
    expect(vi.mocked(setBreakpoint).mock.calls).toEqual([
      ["id", "compile", "visit", true], ["id", "compile", "check", true], ["id", "compile", "visit", false],
    ]);
  });
});
