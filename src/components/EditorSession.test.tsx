// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditorSession } from "./EditorSession";
import { makeSessionView } from "./testSupport/sessionFixture";
import { createSession, getDeploymentConfig, setBreakpoint } from "@/lib/apiClient";

vi.mock("@/lib/apiClient", () => ({
  createSession: vi.fn(), getDeploymentConfig: vi.fn(), setBreakpoint: vi.fn(),
}));
vi.mock("./DebuggerApp", () => ({ DebuggerApp: ({ sessionId }: { sessionId: string }) => <p>{sessionId}</p> }));
const source = "jobs: { check: { steps: [{ run: echo simulation }] } }";
const entry = `/editor#3001.${"7".repeat(48)}`;
beforeEach(() => {
  window.history.replaceState(null, "", entry);
  vi.mocked(getDeploymentConfig).mockResolvedValue({ simulationOnly: true });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    workflowYaml: source, sourcePath: "ci.yml", breakpoints: [{ jobId: "check", stepKey: "step-0" }],
  })));
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

it("hands the current buffer and gutter breakpoint to the full debugger before it can be stepped", async () => {
  const session = makeSessionView({ id: "session-from-editor", breakpoints: [] });
  vi.mocked(createSession).mockResolvedValue({ session, issues: [] });
  vi.mocked(setBreakpoint).mockResolvedValue({ session });
  render(<EditorSession />);
  fireEvent.click(screen.getByRole("button", { name: "Open simulation" }));
  await screen.findByText(session.id);
  expect(createSession).toHaveBeenCalledWith(source, { sourcePath: "ci.yml" });
  expect(setBreakpoint).toHaveBeenCalledWith(session.id, "check", "step-0", true);
  expect(window.location.hash).toBe("");
});

it.each([{ simulationOnly: false }, { simulationOnly: true, teamEnabled: true }])(
  "stops before requesting editor contents when the operator changes deployment mode", async (config) => {
    vi.mocked(getDeploymentConfig).mockResolvedValue(config);
    render(<EditorSession />);
    fireEvent.click(screen.getByRole("button", { name: "Open simulation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("simulation-only");
    expect(fetch).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  },
);
