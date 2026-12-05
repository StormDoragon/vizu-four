// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { CallExplorer } from "./CallExplorer";

it("opens the nested example and steps into the composite source", async () => {
  render(<CallExplorer />);
  fireEvent.click(screen.getByRole("button", { name: "Explore example" }));
  const composite = await screen.findByRole("button", { name: "Composite bundle" });
  fireEvent.click(composite);
  expect(screen.getByText("Input channel ← inputs.channel")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("heading", { name: "Prepare package" })).toBeInTheDocument();
  expect(screen.getByText(".github/actions/bundle/action.yml")).toBeInTheDocument();
});

it("reads referenced YAML from a selected repository and ignores unrelated files", async () => {
  const makeFile = (path: string, contents: string) => {
    const file = new File([contents], path.split("/").pop()!);
    Object.defineProperty(file, "webkitRelativePath", {value: "test-repo/" + path});
    return file;
  };
  render(<CallExplorer />);
  fireEvent.change(screen.getByLabelText("Repository folder"), { target: { files: [
    makeFile(".github/workflows/main.yml", "jobs: { local: {steps: [{uses: ./tools/check}]} }"),
    makeFile("tools/check/action.yml", "runs: {using: composite, steps: [{name: My local step, run: print}]}"),
    makeFile("private-file.txt", "irrelevant"),
  ] } });
  expect(await screen.findByRole("button", { name: "Step My local step" })).toBeInTheDocument();
  expect(screen.queryByText("irrelevant")).toBeNull();
});
