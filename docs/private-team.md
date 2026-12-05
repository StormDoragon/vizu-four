# Private team deployment

Run one Vizu instance for a team with an existing OpenID Connect (OIDC) identity provider. The free, self-hosted profile uses your provider for sign-in, checks an email allowlist and stores saved workflows on a local Docker volume. The debugger simulates workflow steps. Only the HTTPS gateway publishes application traffic. The app's internal network has no external route, so core debugging works independently of GitHub and cloud AI. Release analysis that needs GitHub requires a different network configuration.

## Install

1. Point your team hostname at the Docker host and allow TCP 80 and 443 to reach Caddy for automatic HTTPS.
2. Register a confidential web client in your OIDC provider. Set its exact redirect URI to `https://YOUR-HOST/oauth2/callback`. Configure the provider to admit only assigned team members with verified email addresses and issue `email_verified: true`. OAuth2 Proxy rejects an explicit false claim but accepts a missing claim, so this guarantee must come from your provider. [OAuth2 Proxy v7.15.6 email claim validation](https://github.com/oauth2-proxy/oauth2-proxy/blob/v7.15.6/providers/provider_data.go)
3. In `deploy/private-team`, copy `example.env` to `.env`. Fill in the public hostname, issuer URL, client ID, and client secret. Run `openssl rand -hex 32` twice for **different** values of `VIZU_PROXY_KEY` and `VIZU_HISTORY_KEY`. Generate a URL-safe `OIDC_COOKIE_SECRET` with `openssl rand -base64 32 | tr '/+' '_-'`. Restrict access to this file to the administrator.
4. Create `members.txt` beside the Compose file with one admitted email per line. Use addresses managed by the configured issuer that belong to a single person. Keep the allowlist readable by the login container. An authenticated email is the account identifier, so plan for changes or reuse of an address.
5. From that directory run `docker compose config --quiet`, then `docker compose up -d --build`. Open the configured HTTPS hostname and sign in. Before inviting your team, confirm that an admitted member can sign in and that the provider or gateway denies unlisted and unverified test accounts.

## Save, share, and reopen

Use **Team history** to save a workflow you are authorized to store. A named viewer can read the saved YAML. An editor can also update it. Reopening starts a fresh simulation with the saved breakpoints. The recorded workflow may itself contain hardcoded credentials. Move those out of the YAML before saving it. Step logs and live runner state are outside the saved workflow. To test conditions that depend on a secret, mount a names-only simulation profile and select it in What-If. [Configure simulation secret profiles](simulation-secret-profiles.md)

Back up the history volume together with a **separately protected** copy of `VIZU_HISTORY_KEY`. Restoring the encrypted records requires the original key. Keep this key when redeploying. Back up the volume while the application is stopped, or use a consistent SQLite backup. Removing Compose volumes deletes the stored history.

The store encrypts workflow titles, YAML and selected breakpoints. The database also keeps account email addresses, permissions, timestamps and collaboration activity so it can enforce access and list changes. Protect the volume and its backups accordingly.

## Identity and access

Caddy removes client identity headers and sets a private gateway key. OAuth2 Proxy authenticates the session and adds its verified email when forwarding the request. Vizu checks both values and binds live sessions to that identity. Browser writes must originate at the configured HTTPS origin. Programmatic requests through an authenticated gateway can send `X-Vizu-Client: cli` when they have no browser Origin.

The gateway must be the only public entry point. Keep the Vizu and login services on the private Compose networks, and restrict access to Docker and the host. Use one app process per history volume. For staff departures, revoke access in the identity provider, remove the allowlist entry and invalidate existing gateway sessions according to your identity provider's policy. Use `/oauth2/sign_out` to clear an individual browser's gateway session. The provider can maintain its own login session.

The gateway configuration uses OAuth2 Proxy's header and authentication settings and Caddy's HTTPS reverse proxy. [OAuth2 Proxy configuration](https://oauth2-proxy.github.io/oauth2-proxy/configuration/overview/) · [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

## Private inference

Team mode uses local heuristics by default. To enable a self-hosted model, attach your inference service to the internal `backend` network in a Compose override. Use its service hostname in `VIZU_LOCAL_AI_URL`, for example `http://inference:8080/v1/chat/completions`. Set `VIZU_LOCAL_AI_MODEL` to the served model ID. Add `VIZU_LOCAL_AI_TOKEN` only when that endpoint requires a bearer token. Recreate the `vizu` service after changing these settings. The backend network is internal, so the model must be reachable from within that network or a separately approved private inference network. Private-team mode ignores an inherited cloud AI key. [Model protocol and data flow](../DEPLOY.md#run-an-internal-model)
