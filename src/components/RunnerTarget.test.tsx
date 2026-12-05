import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { parseWorkflow } from "@/lib/workflow/parser";
import { createSession } from "@/lib/engine/session";
import { toSessionView, type SessionView } from "@/lib/engine/serialize";
import { TopBar } from "./TopBar";

afterEach(() => vi.unstubAllEnvs());

function toolbar(view: SessionView) {
  const noop = () => {};
  return renderToStaticMarkup(<TopBar session={view} busy={false} failureCount={0}
    onControl={noop} onToggleBreakOnFailure={noop} onJumpToFailure={noop} onNewSession={noop}
    onToggleHelp={noop} onShare={noop} focusedLabel={null} onClearFocus={noop} />);
}

it("labels matrix target OS in simulation and warns about other OS targets before local execution", () => {
  const workflow = parseWorkflow([
    "jobs:", "  build:", "    strategy:", "      matrix:", "        os: [windows-latest, macos-latest, ubuntu-latest]",
    "    runs-on: ${{ matrix.os }}", "    steps: [{uses: example/task@v1}]",
  ].join("\n")).workflow!;
  vi.stubEnv("VIZU_TEAM_MODE", "1");
  const session = createSession({ workflow, workspaceDir: ".", ownerId: "test" });
  const simulated = toSessionView(session);
  expect(Object.values(simulated.lanes).map(l => l.runnerOs)).toEqual(["Windows", "macOS", "Linux"]);
  expect(simulated.hostOs).toBeUndefined();
  expect(toolbar(simulated)).toContain("Simulated runner: Windows");
  vi.stubEnv("VIZU_TEAM_MODE", "0");
  vi.stubEnv("VIZU_DEMO_MODE", "0");
  const native = toSessionView(session);
  expect(native.hostOs).toBeTruthy();
  expect(toolbar(native)).toContain(`Local shell steps use the ${native.hostOs} host.`);
});
