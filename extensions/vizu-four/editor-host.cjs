// Executed by VS Code or Cursor via --extensionTestsPath, with a fresh editor profile.
exports.run = async function run() {
  const assert = await import("node:assert/strict");
  const vscode = await import("vscode");
  const extension = vscode.extensions.getExtension("StormDoragon.vizu-four");
  assert.ok(extension, "Development extension was not registered");
  await extension.activate();
  assert.ok((await vscode.commands.getCommands(true)).includes("vizuFour.openWorkflow"));
  const source = "jobs:\n  build:\n    steps:\n      - id: snapshot\n        run: echo test\n";
  const document = await vscode.workspace.openTextDocument({ language: "yaml", content: source });
  const editor = await vscode.window.showTextDocument(document);
  const location = new vscode.Location(document.uri, new vscode.Position(4, 0));
  const breakpoint = new vscode.SourceBreakpoint(location);
  vscode.debug.addBreakpoints([breakpoint]);
  const { prepareWorkflow } = await import("./extension.mjs");
  const bridge = await prepareWorkflow(document);
  try {
    const url = new URL(bridge.url);
    const [port, token] = url.hash.slice(1).split(".");
    const snapshot = async () => {
      const response = await fetch(`http://127.0.0.1:${port}/${token}/workflow`, { headers: { Origin: url.origin } });
      assert.equal(response.status, 200);
      return response.json();
    };
    const opened = await snapshot();
    assert.equal(opened.workflowYaml, source);
    assert.deepEqual(opened.breakpoints, [{ jobId: "build", stepKey: "snapshot" }]);
    vscode.debug.removeBreakpoints([breakpoint]);
    assert.deepEqual((await snapshot()).breakpoints, []);
    assert.ok(await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), "# updated\n")));
    assert.equal((await snapshot()).changed, true);
    console.log(`Vizu Four editor host passed: ${vscode.env.appName} ${vscode.version}`);
  } finally {
    bridge.dispose();
    vscode.debug.removeBreakpoints([breakpoint]);
  }
};
