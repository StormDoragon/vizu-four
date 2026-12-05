# Vizu Four for VS Code and Cursor

Open a GitHub Actions YAML file, including unsaved edits, in the full local Vizu Four simulator. The browser debugger mirrors enabled line breakpoints from the editor gutter. Breakpoints inside a multiline command map to the enclosing step.

## Run from source

Install the repository dependencies with `npm ci` at the repository root. Start the simulator in one terminal.

```bash
VIZU_DEMO_MODE=1 npm run dev
```

For PowerShell use `$env:VIZU_DEMO_MODE = '1'` followed by `npm run dev`. From another terminal at the repository root, launch the development extension in your editor of choice.

```bash
code --extensionDevelopmentPath="$(pwd)/extensions/vizu-four" .
cursor --extensionDevelopmentPath="$(pwd)/extensions/vizu-four" .
```

On PowerShell use `code --extensionDevelopmentPath="$PWD/extensions/vizu-four" .` or replace `code` with `cursor`.

1. Open a workflow, for example `examples/workflows/01-simple-ci.yml`.
2. Press **F9** on a step to set a breakpoint.
3. Run **Vizu Four: Debug Current Workflow** from the command palette. Select **Open simulation** in the browser.
4. Use **Continue** and toggle gutter breakpoints while the debugger is open. After editing YAML, launch the command again to load the new document.

The extension sends the selected buffer to the simulator on `127.0.0.1:3000`. Set the editor’s **Vizu Four: Port** if the server uses another port. A temporary loopback connection carries breakpoint updates. The workflow text stays out of URLs. The entry is available on local simulation instances with team mode off.
