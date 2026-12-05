// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StepDetailPanel } from "./StepDetailPanel";
import { makeSessionView, makeStepRecord } from "./testSupport/sessionFixture";
import * as api from "@/lib/apiClient";
import { forgetPatterns, observeFailure, setPatternConsent } from "@/lib/failurePatterns";

describe("StepDetailPanel", () => {
  it("shows a recurring heuristic category and only requests a model after a click", async () => {
    const session = makeSessionView();
    const selection = { laneId: session.laneOrder[0], stepIndex: 0 };
    session.lanes[selection.laneId].steps[0] = makeStepRecord({ status: "failure", conclusion: "failure" });
    const explain = vi.spyOn(api, "explainFailure").mockResolvedValue({
      explanation: { summary: "Tests failed", source: "heuristic", causes: [
        { title: "Test assertions failed", detail: "A test failed", confidence: "high", category: "tests" },
      ] },
    });
    try {
      await setPatternConsent(true, true);
      await observeFailure(true, "earlier", ["tests"]);
      render(<StepDetailPanel session={session} selection={selection} onSessionUpdate={vi.fn()} tabOnly />);
      expect(await screen.findByText("Seen in 2 failures in this tab.")).toBeInTheDocument();
      expect(explain).toHaveBeenCalledExactlyOnceWith(session.id, selection.laneId, 0, true);
      fireEvent.click(screen.getByRole("button", { name: "Re-analyze" }));
      await waitFor(() => expect(explain).toHaveBeenLastCalledWith(session.id, selection.laneId, 0));
    } finally {
      explain.mockRestore();
      await forgetPatterns(true);
    }
  });
  it("renders combinedOutput interleaved with per-stream styling", () => {
    const record = makeStepRecord({
      status: "success",
      conclusion: "success",
      combinedOutput: [
        { stream: "stdout", text: "starting up\n" },
        { stream: "stderr", text: "a warning\n" },
        { stream: "stdout", text: "done\n" },
      ],
    });
    const session = makeSessionView({
      lanes: {
        "build::default": {
          id: "build::default",
          jobId: "build",
          matrix: {},
          status: "success",
          pointer: 1,
          steps: [record],
          env: {},
          extraPath: [],
          outputs: {},
          tempDir: "/tmp/fixture",
        },
      },
      laneOrder: ["build::default"],
      activeLaneId: "build::default",
    });

    render(
      <StepDetailPanel
        session={session}
        selection={{ laneId: "build::default", stepIndex: 0 }}
        onSessionUpdate={vi.fn()}
      />
    );

    const log = screen.getByText("starting up").closest("pre")!;
    const spans = log.querySelectorAll("span");

    // Order preserved exactly as it arrived - not grouped by stream.
    expect(spans).toHaveLength(3);
    expect(spans[0].textContent).toBe("starting up\n");
    expect(spans[1].textContent).toBe("a warning\n");
    expect(spans[2].textContent).toBe("done\n");

    // Only the stderr chunk gets the stream-specific styling.
    expect(spans[0].className).toBe("");
    expect(spans[1].className).toContain("text-red-300");
    expect(spans[2].className).toBe("");
  });

  it("shows a placeholder instead of a log when combinedOutput is empty", () => {
    const record = makeStepRecord({ status: "pending", combinedOutput: [] });
    const session = makeSessionView({
      lanes: {
        "build::default": {
          id: "build::default",
          jobId: "build",
          matrix: {},
          status: "ready",
          pointer: 0,
          steps: [record],
          env: {},
          extraPath: [],
          outputs: {},
          tempDir: "/tmp/fixture",
        },
      },
      laneOrder: ["build::default"],
      activeLaneId: "build::default",
    });

    render(
      <StepDetailPanel
        session={session}
        selection={{ laneId: "build::default", stepIndex: 0 }}
        onSessionUpdate={vi.fn()}
      />
    );

    expect(screen.getByText(/no output yet/i)).toBeInTheDocument();
  });

  it("shows a placeholder, not a crash, for a job with no steps", () => {
    // The parser keeps a job whose `steps:` is empty ("treated as an
    // immediate success"), and the debugger's initial selection for its
    // lane is step 0 - which doesn't exist. The panel read `step.name` off
    // it unconditionally and took the whole page down on load.
    const session = makeSessionView({
      workflow: {
        name: "CI",
        on: "push",
        jobs: { build: { id: "build", needs: [], matrix: null, steps: [] } },
      },
      lanes: {
        "build::default": {
          id: "build::default",
          jobId: "build",
          matrix: {},
          status: "success",
          jobResult: "success",
          pointer: 0,
          steps: [],
          env: {},
          extraPath: [],
          outputs: {},
          tempDir: "/tmp/fixture-tempdir",
        },
      },
    });

    render(
      <StepDetailPanel
        session={session}
        selection={{ laneId: "build::default", stepIndex: 0 }}
        onSessionUpdate={vi.fn()}
      />
    );
    expect(screen.getByText(/no steps/i)).toBeInTheDocument();
  });
});

