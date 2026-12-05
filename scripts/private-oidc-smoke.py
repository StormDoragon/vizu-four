"""Exercise the self-hosted OIDC sign-in flow with isolated fixture users.

Run after building vizu-four:local. Requires Docker Compose 2.24.4+ and Python 3.
"""

import http.cookiejar
import json
import os
import secrets
import shutil
import ssl
import subprocess
import sys
import tempfile
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import HTTPCookieProcessor, HTTPSHandler, ProxyHandler, Request, build_opener


class PostForms(HTMLParser):
    def __init__(self):
        super().__init__()
        self.forms = []
        self.active = None

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == "form" and fields.get("method", "").lower() == "post":
            self.active = {"action": fields.get("action", ""), "inputs": {}}
            self.forms.append(self.active)
        elif tag == "input" and self.active is not None and "name" in fields:
            self.active["inputs"][fields["name"]] = fields.get("value", "")

    def handle_endtag(self, tag):
        if tag == "form":
            self.active = None


def location(url):
    # OAuth callback and consent URLs carry transient codes, state and HMACs in their query.
    parsed = urlsplit(url)
    return f"{parsed.hostname}{parsed.path}"


def issuer_form(page, matches):
    forms = PostForms()
    forms.feed(page.read().decode())
    form = next((f for f in forms.forms if matches(f["inputs"])), None)
    assert form, f"Expected form missing at {location(page.url)}"
    # An omitted action submits to the current URL, including the consent request's HMAC.
    target = urljoin(page.url, form["action"] or page.url)
    assert urlsplit(target).netloc == "issuer:5556", "Unexpected fixture form destination"
    return target, form["inputs"]


def browser():
    tls = ssl.create_default_context(cafile="/fixture/root.crt")
    return build_opener(ProxyHandler({}), HTTPSHandler(context=tls), HTTPCookieProcessor(http.cookiejar.CookieJar()))


def signin_page(client):
    with client.open("https://vizu.test/", timeout=8) as page:
        assert urlsplit(page.url).hostname == "issuer", "Anonymous visitor did not reach the fixture issuer"
        action, _ = issuer_form(page, lambda fields: "login" in fields and "password" in fields)
        return action


def complete_signin(client, email, account):
    action = signin_page(client)
    credentials = urlencode({"login": email, "password": "password"}).encode()
    with client.open(action, data=credentials, timeout=10) as landing:
        print(f"{account} password response: {location(landing.url)}", flush=True)
        if urlsplit(landing.url).hostname == "vizu.test":
            return
        assert urlsplit(landing.url).netloc == "issuer:5556" and urlsplit(landing.url).path == "/dex/approval", (
            f"Unexpected response after {account} password at {location(landing.url)}"
        )
        # Dex honors an explicit upstream consent prompt even with skipApprovalScreen enabled.
        approval, fields = issuer_form(landing, lambda values: values.get("approval") == "approve" and bool(values.get("req")))
    with client.open(approval, data=urlencode(fields).encode(), timeout=10) as landing:
        print(f"{account} consent response: {location(landing.url)}", flush=True)
        assert urlsplit(landing.url).hostname == "vizu.test", f"Expected gateway after consent, got {location(landing.url)}"


def verify():
    deadline = time.monotonic() + 100
    while True:
        try:
            signin_page(browser())
            break
        except (URLError, TimeoutError) as exc:
            if time.monotonic() >= deadline:
                raise RuntimeError("Gateway or fixture issuer failed to start") from exc
            time.sleep(2)

    history = "https://vizu.test/api/history"
    anonymous = browser()
    try:
        with anonymous.open(Request(history, headers={"Accept": "application/json"}), timeout=8) as result:
            assert urlsplit(result.url).hostname == "issuer", "Anonymous history request did not require login"
    except HTTPError as err:
        assert err.code in (401, 403), f"Unexpected anonymous history status {err.code}"

    for username, admitted in [("member", True), ("unlisted", False)]:
        client = browser()
        email = username + "@example.test"
        try:
            complete_signin(client, email, username)
            with client.open(Request(history, headers={"Accept": "application/json"}), timeout=8) as result:
                assert admitted, "Unlisted account reached history"
                assert json.load(result) == {"user": email, "items": []}, "Unexpected signed-in history"
        except HTTPError as err:
            print(f"{username} HTTP {err.code} at {location(err.url)}", flush=True)
            assert not admitted and err.code == 403 and urlsplit(err.url).hostname == "vizu.test", (
                f"Unexpected status for {username}: {err.code} at {location(err.url)}"
            )
    print("Verified anonymous denial, signed-in account history, and unlisted-account denial.")


def run():
    script = Path(__file__).resolve()
    production = script.parents[1] / "deploy" / "private-team"
    fixtures = script.parent / "fixtures" / "oidc"
    with tempfile.TemporaryDirectory(prefix="vizu-oidc-") as raw:
        work = Path(raw)
        client = work / "client"
        client.mkdir()
        shutil.copy(script, client / "smoke.py")
        shutil.copy(production / "compose.yaml", work)
        shutil.copy(fixtures / "dex.yaml", work)
        shutil.copy(fixtures / "compose.test.yaml", work)
        # The production proxy routes and header rules stay identical. Only issuance changes.
        (work / "Caddyfile").write_text("{\n    local_certs\n}\n" + (production / "Caddyfile").read_text())
        (work / "members.txt").write_text("member@example.test\n")
        env = dict(os.environ, VIZU_TEAM_HOST="vizu.test", OIDC_ISSUER_URL="http://issuer:5556/dex",
                   OIDC_CLIENT_ID="vizu-fixture", OIDC_CLIENT_SECRET="fixture-client-secret",
                   OIDC_COOKIE_SECRET=secrets.token_urlsafe(32), VIZU_PROXY_KEY=secrets.token_hex(32),
                   VIZU_HISTORY_KEY=secrets.token_hex(32), VIZU_LOCAL_AI_URL="", VIZU_LOCAL_AI_MODEL="", VIZU_LOCAL_AI_TOKEN="")
        args = ["docker", "compose", "-p", "vizu-oidc-" + secrets.token_hex(5),
                "-f", "compose.yaml", "-f", "compose.test.yaml"]

        def compose(*arguments, check=True, quiet=False):
            return subprocess.run([*args, *arguments], cwd=work, env=env, check=check,
                                  stdout=subprocess.DEVNULL if quiet else None, stderr=subprocess.DEVNULL if quiet else None)

        compose("config", "--quiet")
        try:
            compose("pull", "gateway", "issuer", "login", "client")
            compose("up", "-d", "--no-build", "--pull", "never", "gateway", "issuer", "login", "vizu")
            for _ in range(45):
                copied = compose("cp", "gateway:/data/caddy/pki/authorities/local/root.crt", str(client / "root.crt"), check=False, quiet=True)
                if copied.returncode == 0:
                    break
                time.sleep(2)
            else:
                raise RuntimeError("Fixture gateway did not issue a local CA")
            compose("run", "--rm", "--no-deps", "client")
        except Exception:
            compose("ps", "--all", check=False)
            raise
        finally:
            compose("down", "--volumes", "--remove-orphans", check=False)


if __name__ == "__main__":
    if sys.argv[1:] == ["--client"]:
        verify()
    else:
        run()
