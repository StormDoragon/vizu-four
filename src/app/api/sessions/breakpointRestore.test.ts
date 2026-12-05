import { expect, it, vi } from "vitest";
import { deleteSessionAndWorkspace } from "@/lib/engine/store";
import { POST } from "./route";

vi.mock("@/lib/engine/ownership", () => ({ ensureOwnerId: async () => "breakpoint-test-owner" }));

it("opens a fresh session with only breakpoints that exist in the supplied workflow", async () => {
  const workflowYaml = "jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - id: setup\n        uses: actions/checkout@v4\n";
  const open = (breakpoints: string[]) => POST(new Request("http://localhost/api/sessions", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ workflowYaml, breakpoints }),
  }));
  expect((await open(["missing:setup"])).status).toBe(400);
  const saved = await open(["build:setup"]);
  expect(saved.status).toBe(200);
  const { session } = await saved.json();
  try {
    expect(session.breakpoints).toEqual(["build:setup"]);
    expect(session.lanes[session.laneOrder[0]].steps[0].status).toBe("pending");
  } finally {
    await deleteSessionAndWorkspace(session.id);
  }
});
