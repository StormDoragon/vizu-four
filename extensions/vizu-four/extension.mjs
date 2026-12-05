import path from "node:path";
import * as vscode from "vscode";
import { openBridge, selectedSteps, stepLocations } from "./bridge.mjs";

export async function prepareWorkflow(document) {
  const workflowYaml = document.getText();
  const locations = stepLocations(workflowYaml);
  const version = document.version;
  const sourcePath = path.basename(document.fileName);
  const port = vscode.workspace.getConfiguration("vizuFour").get("port", 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Vizu Four port.");
  const markers = () => {
    if (document.version !== version || document.isClosed) return { changed: true };
    const lines = vscode.debug.breakpoints.filter((bp) =>
      bp instanceof vscode.SourceBreakpoint && bp.enabled && bp.location.uri.toString() === document.uri.toString()
    ).map((bp) => bp.location.range.start.line);
    return { breakpoints: selectedSteps(locations, lines) };
  };
  const bridge = await openBridge(`http://127.0.0.1:${port}`, { workflowYaml, sourcePath }, markers);
  return bridge;
}

export function activate(context) {
  let active;
  const launch = async () => {
    const document = vscode.window.activeTextEditor?.document;
    if (!document || !/\.ya?ml$/i.test(document.fileName)) {
      await vscode.window.showErrorMessage("Open a GitHub Actions workflow YAML file first.");
      return;
    }
    try {
      const bridge = await prepareWorkflow(document);
      active?.dispose();
      active = bridge;
      if (!(await vscode.env.openExternal(vscode.Uri.parse(bridge.url)))) {
        bridge.dispose();
        throw new Error("The browser could not be opened.");
      }
    } catch (error) {
      await vscode.window.showErrorMessage(`Vizu Four: ${error.message}`);
    }
  };
  context.subscriptions.push(vscode.commands.registerCommand("vizuFour.openWorkflow", launch),
    vscode.debug.onDidChangeBreakpoints(() => active?.publish()),
    vscode.workspace.onDidChangeTextDocument(() => active?.publish()),
    vscode.workspace.onDidCloseTextDocument(() => active?.publish()),
    { dispose() { active?.dispose(); } });
}
