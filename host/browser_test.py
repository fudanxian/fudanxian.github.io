"""Local HTTPS Wrangler only. The demo login is not a deployment credential."""
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ORIGIN = "https://127.0.0.1:8917"
LOGIN = {"username": "demo", "password": "a" * 43, "origin": ORIGIN}
PAGES = Path(__file__).resolve().parents[1] / "docs"
PRIVATE = ["draw.html", "draw.js", "draw-stage.js", "download.js", "draw.css"]


def check_access(engine):
    for name in PRIVATE:
        assert not (PAGES / name).exists()
    for login in [None, {**LOGIN, "username": "removed"}, {**LOGIN, "password": "b" * 43}]:
        client = engine.request.new_context(ignore_https_errors=True, http_credentials=login)
        for name in ["", *PRIVATE, "assets/campus.png", "draw.js?v=stream"]:
            response = client.get(f"{ORIGIN}/{name}")
            assert response.status == 401 and not response.body()
            assert response.headers["www-authenticate"].startswith("Basic ")
            assert "no-store" in response.headers["cache-control"]
        client.dispose()
    client = engine.request.new_context(ignore_https_errors=True, http_credentials=LOGIN)
    assert client.post(ORIGIN + "/").status == 405
    assert client.get(ORIGIN + "/registration.html").status == 404
    for name in ["", *PRIVATE, "assets/icons/Minimize-white.svg"]:
        response = client.get(f"{ORIGIN}/{name}")
        assert response.status == 200 and response.body()
        assert "no-store" in response.headers["cache-control"]
        assert response.headers["x-frame-options"] == "DENY"
    client.dispose()


def check_draw(browser, width, height):
    context = browser.new_context(ignore_https_errors=True, http_credentials=LOGIN,
                                  viewport={"width": width, "height": height})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("response", lambda r: errors.append(r.status) if r.status >= 400 and r.status != 401 else None)

    def local_only(route):
        if route.request.method == "GET" and route.request.url.startswith(ORIGIN + "/"):
            return route.continue_()
        errors.append("unexpected external or non-GET request")
        return route.abort()

    context.route("**/*", local_only)
    assert page.goto(ORIGIN + "/").status == 200
    el = page.locator
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("Array.from(document.images).every(i => i.complete && i.naturalWidth > 0)")
    names = ["测试甲", "测试乙", "测试丙"]
    el("#tickets").fill("\n".join(names))
    el("#entry button").click()
    el("#confirm").click()
    for _ in range(2):
        el("#start").click()
        el("#confirm").click()
        expect(el(".name-stream")).to_be_visible()
        el("#reveal").click()
        expect(el("#reveal")).to_be_hidden()
    winners = el("#history li span").all_text_contents()
    assert len(set(winners)) == 2 and set(winners).issubset(names)
    page.reload()
    expect(el("#history li span")).to_have_text(winners)
    el("#reset").click()
    el("#confirm").click()
    expect(el("#entry")).to_be_visible()
    assert page.evaluate("!sessionStorage.length && !localStorage.length")
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    with sync_playwright() as engine:
        check_access(engine)
        print("access boundary ok", flush=True)
        edge = engine.chromium.launch(channel="msedge")
        for viewport in [(390, 844), (1440, 900)]:
            check_draw(edge, *viewport)
            print("draw", viewport[0], "ok", flush=True)
        edge.close()
