// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as drafts from "@/lib/replayDraft";
import { importRun } from "@/lib/replay";
import { ReplayFixPanel } from "./ReplayFixPanel";

it("shows the diff in read-only mode and requires a distinct token and explicit review before a local draft", async () => {
  const run = { id: 8, run_attempt: 1, name: "CI", status: "completed", conclusion: "failure", event: "push",
    repository: { full_name: "test/repo" }, head_repository: { full_name: "test/repo" },
    head_branch: "main", head_sha: "a".repeat(40), path: ".github/workflows/ci.yml" };
  const data = [Response.json(run), Response.json({ total_count: 1, jobs: [{ id: 17, name: "build", conclusion: "failure", steps: [] }] }),
    new Response("jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/cache@v2\n")];
  const replay = await importRun("https://github.com/test/repo/actions/runs/8", "", undefined, async () => data.shift()!);
  const props = { replay, jobId: 17, log: "##[error]This request has been automatically failed because it uses a deprecated version of 'actions/cache: v2'.", getReadToken: () => "reader" };
  const open = vi.spyOn(drafts, "openCacheDraft").mockResolvedValue("https://github.com/test/repo/pull/5");
  try {
    const view = render(<ReplayFixPanel {...props} localWritesAllowed={false} />);
    expect(screen.getByRole("button", { name: "Download patch" })).toBeInTheDocument();
    expect(screen.queryByText("Open a draft pull request")).not.toBeInTheDocument();
    view.rerender(<ReplayFixPanel {...props} localWritesAllowed />);
    fireEvent.click(screen.getByText("Open a draft pull request"));
    const button = screen.getByRole("button", { name: "Create reviewed draft PR" });
    const input = screen.getByLabelText("Separate fine-grained write token");
    const checkbox = screen.getByRole("checkbox");
    expect(button).toBeDisabled();
    fireEvent.change(input, { target: { value: "reader" } });
    fireEvent.click(checkbox); fireEvent.click(button);
    expect(open).not.toHaveBeenCalled();
    expect(input).toHaveValue("");
    fireEvent.change(input, { target: { value: "writer" } }); fireEvent.click(button);
    expect(await screen.findByRole("link", { name: "View draft pull request" })).toHaveAttribute("href", "https://github.com/test/repo/pull/5");
    expect(open).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("");
  } finally { open.mockRestore(); }
});
