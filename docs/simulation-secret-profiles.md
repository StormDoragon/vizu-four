# Team simulation secret profiles

Private-team sessions start with an empty secrets context. In **What-If**, a profile lets a member test conditions such as `secrets.REGISTRY_TOKEN != ''`. The debugger generates deterministic, nonempty dummy strings, and applies the usual secret masking to displays and logs. It never connects to a secrets manager. A profile contains names only. Each person applies a profile to their own live session.

Mount a JSON file into the Vizu service and set `VIZU_TEAM_SECRET_PROFILES_FILE` to the path **inside the container**. For example, with this file in `simulation-profiles.json`:

```json
{
  "pull-request": [],
  "release": ["GITHUB_TOKEN", "REGISTRY_TOKEN"]
}
```

Add this fragment to your Compose override and recreate the `vizu` service.

```yaml
services:
  vizu:
    environment:
      VIZU_TEAM_SECRET_PROFILES_FILE: /etc/vizu/simulation-profiles.json
    volumes:
      - ./simulation-profiles.json:/etc/vizu/simulation-profiles.json:ro
```

Choose **What-If → Simulation secret profile → Apply profile**. The selected names replace the entire previous set, including `GITHUB_TOKEN`. **Clear simulated secrets** removes every name. Changes take effect for subsequent steps. Use a new session to reevaluate job conditions that the debugger already decided. Team history omits fixture values. Manual secret values are rejected by the private-team session creation and What-If endpoints.

The file limit is 64 KiB. It accepts up to 64 profiles, with up to 64 unique names each. Profile identifiers use 1–48 ASCII letters, numbers, hyphens or underscores and begin with a letter or number. Secret names use 1–64 uppercase ASCII letters, numbers or underscores and begin with a letter or underscore. Object-valued entries and extra metadata are rejected. The service rereads the mounted file when loading or applying a named profile.
