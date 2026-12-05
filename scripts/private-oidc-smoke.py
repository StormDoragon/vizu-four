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


class PasswordForm(HTMLParser):
    action = None

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == "form" and fields.get("method", "").lower() == "post":
            self.action = fields.get("action")


def browser():
    tls = ssl.create_default_context(cafile="/fixture/root.crt")
    return build_opener(ProxyHandler({}), HTTPSHandler(context=tls), HTTPCookieProcessor(http.cookiejar.CookieJar()))


def signin_page(client):
    with client.open("https://vizu.test/", timeout=8) as page:
        assert urlsplit(page.url).hostname == "issuer", "Anonymous visitor did not reach the fixture issuer"
        form = PasswordForm()
        form.feed(page.read().decode())
        assert form.action, "Dex password form is missing"
        action = urljoin(page.url, form.action)
        assert urlsplit(action).netloc == "issuer:5556", "Unexpected password destination"
        return action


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
        action = signin_page(client)
        credentials = urlencode({"login": email, "password": "password"}).encode()
        try:
            with client.open(action, data=credentials, timeout=10) as landing:
                assert urlsplit(landing.url).hostname == "vizu.test", "Login did not finish at the gateway"
            with client.open(Request(history, headers={"Accept": "application/json"}), timeout=8) as result:
                assert admitted, "Unlisted account reached history"
                assert json.load(result) == {"user": email, "items": []}, "Unexpected signed-in history"
        except HTTPError as err:
            assert not admitted and err.code == 403, f"Unexpected status for {username}: {err.code}"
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
