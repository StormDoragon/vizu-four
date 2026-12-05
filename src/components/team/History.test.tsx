// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HistoryDetail } from "./HistoryDetail";
import { NewSavedWorkflow } from "./WorkflowForm";
import { HistoryLibrary } from "./HistoryLibrary";
import * as history from "@/lib/team/historyClient";
import * as api from "@/lib/apiClient";
import type { HistoryDetails, HistoryRole } from "@/lib/team/historyTypes";
import { makeSessionView } from "../testSupport/sessionFixture";

const {push, replace} = vi.hoisted(() => ({push: vi.fn(), replace: vi.fn()}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));
afterEach(() => { vi.restoreAllMocks(); push.mockClear(); replace.mockClear(); });

const source = "name: Checks\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok";
function snapshot(role: HistoryRole): HistoryDetails {
  return { item: {id: "saved-one", title: "Pull request checks", owner: "owner@example.test",
    role, createdAt: "2026-01-01T10:00:00Z", updatedAt: "2026-01-03T08:30:00Z", jobCount: 1, version: 2},
    workflowYaml: source, breakpoints: ["check:step-0"],
    ...(role === "owner" ? { members: [], audit: [{ at: "2026-01-01T10:00:00Z", actor: "owner@example.test", action: "created", subject: null }] } : {}) };
}

describe("private workflow history", () => {
  it("lists owned and shared snapshots for the signed-in operator", async () => {
    vi.spyOn(history, "listHistory").mockResolvedValue({user: "ana@example.test", items: [snapshot("viewer").item]});
    render(<HistoryLibrary />);
    expect(await screen.findByText("Signed in as ana@example.test")).toBeInTheDocument();
    expect(screen.getByRole("link", {name: /Pull request checks/})).toHaveAttribute("href", "/history/saved-one");
  });

  it("shows a viewer the source and breakpoints with no mutation, simulation or membership controls", async () => {
    vi.spyOn(history, "readHistory").mockResolvedValue(snapshot("viewer"));
    render(<HistoryDetail id="saved-one" />);
    expect(await screen.findByLabelText("Workflow YAML")).toHaveTextContent("name: Checks");
    expect(screen.getByText("check:step-0")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText("Sign-in email")).toBeNull();
  });

  it("starts an editor's own simulation only on click, with the saved breakpoints", async () => {
    vi.spyOn(history, "readHistory").mockResolvedValue(snapshot("editor"));
    const create = vi.spyOn(api, "createSession").mockResolvedValue({session: makeSessionView({id:"fresh"}), issues: []});
    render(<HistoryDetail id="saved-one" />);
    const start = await screen.findByRole("button", {name: "Start personal simulation"});
    expect(create).not.toHaveBeenCalled();
    expect(screen.queryByText("Manage access")).toBeNull();
    fireEvent.click(start);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/debug/fresh?history=saved-one"));
    expect(create).toHaveBeenCalledWith(source, {breakpoints: ["check:step-0"]});
  });

  it("lets the owner grant and revoke a named editor with an updated activity entry", async () => {
    const before = snapshot("owner");
    const shared = {...before, members: [{email: "new@example.test", role: "editor" as const}],
      audit: [{actor: "owner@example.test", subject: "new@example.test", action: "shared-editor", at: before.item.updatedAt}]};
    vi.spyOn(history, "readHistory").mockResolvedValueOnce(before).mockResolvedValueOnce(shared).mockResolvedValue(before);
    const member = vi.spyOn(history, "setMember").mockResolvedValue({ok:true});
    render(<HistoryDetail id="saved-one" />);
    fireEvent.change(await screen.findByLabelText("Sign-in email"), {target: {value: "new@example.test"}});
    fireEvent.change(screen.getByLabelText("Access level"), {target: {value:"editor"}});
    fireEvent.click(screen.getByRole("button", {name:"Set access"}));
    const remove = await screen.findByRole("button", {name:"Remove access for new@example.test"});
    expect(member).toHaveBeenCalledWith("saved-one", "new@example.test", "editor");
    expect(screen.getByText(/granted editor access to/)).toBeInTheDocument();
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByRole("button", {name:/Remove access for/})).toBeNull());
    expect(member).toHaveBeenCalledWith("saved-one", "new@example.test", null);
  });

  it("prefills live source and lets the operator deselect breakpoints before saving", async () => {
    history.rememberTeamSource("current", source);
    vi.spyOn(api, "getSession").mockResolvedValue({session: makeSessionView({id:"current", breakpoints:["check:step-0"]})});
    const save = vi.spyOn(history, "saveHistory").mockResolvedValue({item:snapshot("owner").item});
    render(<NewSavedWorkflow sessionId="current" />);
    expect(await screen.findByLabelText("Workflow YAML")).toHaveValue(source);
    fireEvent.change(screen.getByLabelText("Workflow title"), {target:{value:"CI checks"}});
    fireEvent.click(screen.getByRole("checkbox", {name:"check:step-0"}));
    fireEvent.click(screen.getByRole("button", {name:"Save to history"}));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/history/saved-one"));
    expect(save).toHaveBeenCalledWith("CI checks", source, []);
  });
});
