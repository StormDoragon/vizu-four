// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetPatterns, observeFailure, patternSnapshot, readPatterns, setPatternConsent } from "./failurePatterns";

afterEach(async () => {
  await forgetPatterns(false);
  await forgetPatterns(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("local failure counts", () => {
  it("stores nothing by default and only approved category counters after opt-in", async () => {
    const outbound = vi.fn();
    vi.stubGlobal("fetch", outbound);
    await observeFailure(false, "private-workflow-name:build", ["tests"]);
    expect(patternSnapshot(false)).toBeNull();
    await setPatternConsent(false, true);
    await observeFailure(false, "private-workflow-name:build", ["tests", "tests", "stdout with secret", "__proto__", { name: "token" }]);
    await observeFailure(false, "private-workflow-name:build", ["tests"]);
    await observeFailure(false, "another-workflow", ["tests", "timeout"]);
    expect(JSON.parse(patternSnapshot(false)!)).toEqual({ enabled: true, counts: { tests: 2, timeout: 1 } });
    expect(outbound).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(1);
  });
  it("pauses, resumes, and erases consent as well as counts", async () => {
    await setPatternConsent(false, true);
    await observeFailure(false, "first", ["timeout"]);
    await setPatternConsent(false, false);
    await observeFailure(false, "second", ["timeout"]);
    expect(readPatterns(patternSnapshot(false))).toEqual({enabled:false, counts:{timeout:1}});
    await setPatternConsent(false, true);
    await observeFailure(false, "second", ["timeout"]);
    expect(readPatterns(patternSnapshot(false)).counts.timeout).toBe(2);
    await forgetPatterns(false);
    await observeFailure(false, "third", ["tests"]);
    expect(patternSnapshot(false)).toBeNull();
  });
  it("private-team consent and counts never touch browser storage", async () => {
    await setPatternConsent(false, true);
    await observeFailure(false, "public", ["tests"]);
    const stored = patternSnapshot(false);
    const get = vi.spyOn(Storage.prototype,"getItem");
    const set = vi.spyOn(Storage.prototype,"setItem");
    expect(patternSnapshot(true)).toBeNull();
    await setPatternConsent(true,true);
    await observeFailure(true, "team-run", ["credentials"]);
    expect(readPatterns(patternSnapshot(true)).counts).toEqual({credentials:1});
    expect(get).not.toHaveBeenCalled(); expect(set).not.toHaveBeenCalled();
    expect(patternSnapshot(false)).toBe(stored);
  });
});
