# Deploying the public demo

> **Before you deploy anywhere shared or public: set `VIZU_DEMO_MODE=1`.**
> `run:` steps otherwise execute real shell commands as this process — see
> [Security note for public demos](#security-note-for-public-demos) below
> for exactly why this isn't optional.

This app is a **long-running Node process**, not a pure serverless function:

- Debug sessions live in an in-memory store (`src/lib/engine/store.ts`)
- `run:` steps spawn real `bash` child processes and write to a scratch workspace on disk

Because of that, **Vercel / Netlify serverless is a poor fit** (no sticky process, limited subprocess + filesystem). Prefer a host that runs a single Node server:

| Host | Notes |
|------|--------|
| [Railway](https://railway.app) | Simple `npm run build && npm start`, free tier often enough for a demo |
| [Fly.io](https://fly.io) | Good for a small always-on VM |
| [Render](https://render.com) | Web Service, Node environment |
| Any VPS / Docker | Self-hosted Compose, or a single Node process behind a proxy. |

## Render quickstart (recommended: free, one instance, no card)

The in-memory session store (`src/lib/engine/store.ts`) lives in a single
process's memory. Any host that runs **more than one instance** of that
process — including Vercel's serverless model, where each request can land
on a different Lambda with its own empty memory — will intermittently
"lose" a session mid-debug. Render's free Web Service tier runs exactly
**one** instance, so this class of bug can't happen there.

1. Push this repo to GitHub (already done for this branch).
2. In the Render dashboard: **New +** → **Blueprint**, connect this repo.
   Render reads [`render.yaml`](./render.yaml) at the repo root and creates
   the service pre-configured with `VIZU_DEMO_MODE=1`, `npm ci && npm run
   build` as the build command, and `npm start` as the start command — no
   manual field-filling needed.
3. Wait for the first build to finish, then open the assigned
   `https://<name>.onrender.com` URL and confirm demo mode is on (see
   "After deploy" below) before sharing it.

Live at **https://vizu-four.onrender.com** — verified: `/api/config` returns
`{"simulationOnly":true}`, and the one-click failure demo lands on a real
failed step with the mocked exit code and stderr.

Free-tier tradeoff: the instance spins down after ~15 minutes idle, so the
first request after a quiet period is slow to wake it back up. That's a
latency cost, not a correctness one — the session-loss bug this section
opened with only happens with *multiple concurrent* instances, which the
free tier never runs.

## Requirements

- Node.js **20+**
- Unix-like environment with `bash` on `PATH` (matches GitHub's default shell)
- Core Debug can run offline. GitHub-backed features need access to GitHub. Optional model-assisted features need access to the operator's configured model.

## Build & run (production)

```bash
npm ci
npm run build
npm start
# listens on PORT (default 3000)
```

## Environment variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `PORT` | No | Listen port (default `3000`) |
| `ANTHROPIC_API_KEY` | No | Enables optional Claude calls on deployments that permit cloud AI. Private-team mode ignores this key. |
| `VIZU_LOCAL_AI_URL`, `VIZU_LOCAL_AI_MODEL` | No | Internal chat-completions endpoint and model ID for Debug explanations and Release wording. |
| `VIZU_LOCAL_AI_TOKEN` | No | Bearer credential for the internal model. |
| `VIZU_DEMO_MODE` | **Yes, on any shared or publicly-reachable host** | Set to `1` to disable real `run:` execution (simulation-only). See the security note below — this is not optional once anyone but you can reach the instance. |
| `VIZU_AI_MAX_CALLS_PER_WINDOW` | No | Live Claude calls allowed per 10 minutes, instance-wide (default `200`) |
| `VIZU_AI_MAX_CONCURRENT` | No | Live Claude calls allowed in flight at once (default `4`) |
| `VIZU_AI_TIMEOUT_MS` | No | How long one Claude call may take before it is abandoned (default `20000`) |

### If you set `ANTHROPIC_API_KEY` on a shared host

That key is the only way this app can spend your money, and the explanation
endpoint is reachable by anyone who can reach the instance. Three bounds
apply by default and are worth setting deliberately:

- **Spend**, via `VIZU_AI_MAX_CALLS_PER_WINDOW`. This is the actual cap.
- **Concurrency**, via `VIZU_AI_MAX_CONCURRENT`. A burst can hold open more
  sockets and memory than the spend cap suggests, because none of those
  calls have completed yet.
- **Per-call timeout**, via `VIZU_AI_TIMEOUT_MS`, so a hung provider call
  does not occupy a concurrency slot indefinitely and turn an outage there
  into an outage here.

Running out of budget is not an error: the endpoint falls back to the
offline heuristic explanation, so the feature degrades rather than breaking.
A value that is not a positive integer falls back to the default rather than
being read as "unlimited", so a typo cannot silently remove the bound.

Per-visitor rate limits on the endpoint are separate and always on, so one
visitor cannot consume the whole instance budget before anyone else can.

## Self-host the debugger with Docker Compose

From the repository root on a machine with Docker Engine and Compose v2, start one instance.

```sh
docker compose up --build --detach --wait
docker compose ps
```

Open <http://127.0.0.1:3000>, choose the bundled condition simulation, and step through its jobs. The health probe reads `/api/config` and checks that simulation is enabled. Set `VIZU_PORT` to change the host port. To shut down, run `docker compose down`.

The default service binds to loopback and runs as the unprivileged Node user. Its root filesystem is read-only, with disposable storage for sessions and caches. Workflow steps are simulated. The image includes the example workflows and disables Next.js telemetry. Running sessions are process-local and end when the instance restarts. For a shared deployment with authenticated access, see the [private-team deployment guide](docs/private-team.md).

### Run an internal model

Both failure explanations and optional Release wording support an operator-managed endpoint that implements the OpenAI-compatible chat completions protocol. Set the exact endpoint URL and the model identifier served there, then recreate the app. For example, put the following in a local Compose `.env` with the correct internal hostname and model for your installation.

```dotenv
VIZU_LOCAL_AI_URL=http://inference.internal:8080/v1/chat/completions
VIZU_LOCAL_AI_MODEL=my-internal-model
```

The hostname must resolve inside the container. An optional `VIZU_LOCAL_AI_TOKEN` supplies the endpoint's bearer credential. Restrict access to any credentials file and use TLS across untrusted links. The app sends a non-streaming chat request, enforces its existing shared request budget and timeout, and accepts validated JSON content from a completed response. The UI identifies self-hosted output. When a local model is unavailable, the application uses its built-in analysis. Configuring a local model prevents cloud fallback.

### Offline operations and licensing

Build the image on a connected machine, save it, and transfer the image archive plus `compose.yaml` using your organization's software-distribution process. On the destination, load the image and start without building or pulling.

```sh
# On the build machine
docker compose build
docker save --output vizu-four.tar vizu-four:local
# On the destination
docker load --input vizu-four.tar
docker compose up --no-build --pull never --detach --wait
```

Core Debug works with the bundled workflows or pasted YAML, local heuristics, and no external network access. Release comparisons and importing a GitHub run require GitHub connectivity. Select an internal model when optional generated text must stay inside your network, and control egress at the deployment boundary. The model server's operator controls its logs and retention.

Vizu Four uses the MIT license. Keep the copyright and license notice when distributing copies. Review the base image, bundled dependencies and any model weights under their own licenses. The free self-hosted service requires no subscription. [Repository license](LICENSE)

## After deploy

1. Confirm the instance is actually running in demo mode (see the security
   note below) **before** sharing the URL with anyone.
2. Open the public URL and confirm the five example buttons load.
3. Start **Needs Chain** or **Matrix Build**, step through a failure, confirm the graph + inspector work.
4. Paste the live URL into the README **Live demo** section and close issue #1.

## Security note for public demos

`run:` steps execute as real child processes with this server's own shell
privileges. Anyone who can reach the instance can execute arbitrary shell
commands as that process user — including reading environment variables,
the filesystem, and anything else that process can reach. Railway/Fly/
Render's free and shared tiers, and any VPS you don't fully control
end-to-end, all count as **shared hosts** for this purpose: the workload is
either multi-tenant at the infrastructure layer, or reachable by anyone on
the internet, which is the same exposure either way.

**On a shared or publicly-reachable host, `VIZU_DEMO_MODE=1` is required, not
optional.** This is what actually removes the risk — it disables `run:`
execution entirely (see `src/lib/deployment.ts`), rather than merely
containing the blast radius of code that's still running. Everything else
in the debugger (expressions, matrix expansion, `if:` conditions,
breakpoints, `uses:` simulation) behaves identically in demo mode; only real
shell execution is turned off. The server itself only *warns* on startup if
you forget (`warnIfUnsafeDeployment()` — check your deploy logs for it), it
can't enforce this from inside the process, so setting the variable is on
you.

### Abuse limits and what they actually assume

Session creation is limited in three scopes: per visitor (an `httpOnly`
cookie), per client address, and a global ceiling for the whole process,
plus caps on how many sessions may be live at once.

Only the global scope is unconditional. The per-visitor scope is keyed on a
cookie the visitor can simply discard, and the address scope reads the last
`x-forwarded-for` entry — which is trustworthy **only if your host always
appends or overwrites that entry and nothing can reach the process around
it**. Render does sit in front of the app this way, but that has not been
verified end to end here, and behind a longer proxy chain the last entry can
be an intermediary shared by many visitors. Treat per-visitor and per-address
as best-effort layers; the global ceiling and the live-session caps are what
actually bound the instance.

The rest of these are worth doing in addition, never instead:

- Run as a non-root user
- Prefer an isolated VM / container with tight network egress
- Do not attach real production secrets or privileged cloud credentials
- Consider IP allowlisting or basic auth if abuse becomes a problem

Running with real `run:` execution enabled (`VIZU_DEMO_MODE` unset) is only
appropriate for a single-user local install, or a host you're certain
nobody else can reach — the local-first, single-user use case this app was
originally built for.
