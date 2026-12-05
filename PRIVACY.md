# Privacy and data handling

**Effective date:** September 30, 2026
**Operator:** StormDoragon, the Vizu Four repository maintainer

This notice describes the repository's current behavior. Vizu Four is an
experimental, local-first MVP, not a hosted production service.

## Local use

When you run Vizu Four locally, workflow and debugging data is processed by
the local Next.js process and your browser. Local `run:` steps execute with
your user account's privileges.

## Public demo

The public demo at <https://vizu-four.onrender.com> runs in simulation-only
mode. It does not spawn `run:` commands or browse the host working tree.

Creating a debugging session sends the workflow and supplied debugging values
to the demo server. Sessions are stored in process memory and are reclaimed
after approximately two hours of inactivity or when the process restarts.
An anonymous `httpOnly` cookie scopes session access to the visitor; it is
isolation, not user authentication.

Do not enter confidential workflow content, production credentials, or
personal data into the public demo.

## Browser storage

The browser uses local storage for the selected theme, cached workflow source,
and non-secret debugging preferences. Secret values are not written to local
storage; secret names may be remembered so the UI can ask you to re-enter them.
Clear site data in your browser to remove this local state.

## Share links

Share links are self-contained and reversible. Anyone with a share link can
decode the workflow YAML, event/context values, environment overrides,
variables, and mocked results included in it. Dedicated What-If secret values
are excluded, but ordinary values may still be sensitive.

Treat share links as sensitive. Do not create or distribute one until you have
reviewed all included workflow text and values.

## Failure explanations

**Local failure patterns** is an optional counter for recognized diagnostic categories.
Opening a failed step uses deterministic analysis. Selecting the explanation button
can request a model response. With counting enabled, a recurring category shows
the number of failures in which you have seen it. Only category counts and consent
are retained. The counters never go to the server, to other users or to a model.
In private-team mode they live in the current tab's memory. Otherwise they
use this origin's browser storage. Choose **Local failure patterns** from Debug
to pause or erase the counts. Reopening a failure after a reload may count it
again on an installation using browser storage.

Failure explanations use local heuristics by default. Operators can configure a
self-hosted model to receive masked failure context on their own infrastructure.
On deployments that permit cloud AI, operators may configure Anthropic instead.
The destination receives the selected step's available script, model prompt,
and excerpts of its logs. Arbitrary workflow output may contain sensitive
information even after known secrets are masked. The deployment's model
provider controls its own retention.

## GitHub run replay

The run replay screen reads run metadata, workflow source, and available logs
directly from GitHub in the browser. An optional read-only token is accepted
only on a loopback deployment and stays in page memory. Requests that carry
the token go to GitHub's API. Replay displays imported data without sending it
to a model or starting a workflow.

## Release Intelligence

Release sends a public repository name and base/head refs to the application
server, which requests public metadata from GitHub without credentials.
Results are returned to the browser with `Cache-Control: no-store`; there is
no release database or local-storage history. Navigating away discards the
view, including any local inclusion or wording edits. Those edits are not sent
to the server or AI provider. Copying Markdown places the selected revised
draft on your clipboard.

The existing anonymous owner cookie also scopes release request limits;
per-owner/address counters are held in process memory. If you explicitly
enable AI wording, eligible public change titles and evidence identifiers are
sent to the model provider identified on the form. Security-flagged
changes are excluded from that prompt. Key absence, budget refusal, provider
errors, and invalid output use deterministic wording. Detection and masking
cannot guarantee arbitrary public metadata is free of sensitive information.
Never supply tokens, private repository content, or personal data.

## Analytics and third parties

The repository does not include product analytics. Hosting and infrastructure
providers may process ordinary request metadata under their own policies.

## Changes

This notice should be updated whenever storage, analytics, authentication,
hosting, or third-party data flows change.

For non-sensitive privacy questions, open a GitHub issue. Report security
concerns using the private process described in [SECURITY.md](./SECURITY.md).
