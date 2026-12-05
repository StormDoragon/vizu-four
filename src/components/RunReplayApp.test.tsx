// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RunReplayApp } from "./RunReplayApp";

afterEach(() => vi.unstubAllGlobals());

it("opens the first failed step, steps through recorded results and reads the selected log on demand", async () => {
  const sha = "a".repeat(40);
  const fetcher = vi.fn(async (url: string) => {
    if (url.endsWith("/actions/runs/89")) return Response.json({
      id: 89, name: "PR checks", repository: { full_name: "team/demo" }, run_attempt: 1, head_sha: sha,
      head_branch: "main", event: "push", status: "completed", conclusion: "failure", path: ".github/workflows/ci.yml",
    });
    if (url.includes("/attempts/1/jobs?")) return Response.json({ total_count: 1, jobs: [
      { id: 7, name: "build", conclusion: "failure", steps: [
        { number: 1, name: "Install", conclusion: "success" }, { number: 2, name: "Compile", conclusion: "failure" },
      ] },
    ] });
    if (url.includes("/contents/")) return new Response("jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps: []");
    if (url.endsWith("/actions/jobs/7/logs")) return new Response("The compiler reported four errors.");
    throw new Error("Unexpected URL " + url);
  });
  vi.stubGlobal("fetch", fetcher);
  render(<RunReplayApp />);
  fireEvent.change(screen.getByLabelText("GitHub Actions run URL"), { target: { value: "https://github.com/team/demo/actions/runs/89" } });
  fireEvent.click(screen.getByRole("button", { name: "Import run" }));
  expect(await screen.findByRole("heading", { name: "Compile" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Next step" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
  expect(screen.getByRole("heading", { name: "Install" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "First failure" }));
  expect(screen.getByRole("heading", { name: "Compile" })).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByRole("button", { name: "Load job log" }));
  expect(await screen.findByText("The compiler reported four errors.")).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(4);
});
