"""Only run against the isolated Wrangler rehearsal database on loopback."""
from os import environ
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ORIGIN = "https://127.0.0.1:8917"
LOGIN = {"username": "demo", "password": "a" * 43, "origin": ORIGIN}
STAFF = {"username": "staff", "password": "b" * 43, "origin": ORIGIN}
HOST = {"username": "speaker", "password": "c" * 43, "origin": ORIGIN}
HEADERS = {"Origin": ORIGIN}
PAGES = Path(__file__).resolve().parents[1] / "docs"


def check_access(engine):
    private = ["draw.html", "draw.js", "draw-stage.js", "download.js", "draw.css", "checkin", "desk.js", "desk.css"]
    for name in private:
        assert not (PAGES / name).exists()
    for login in [None, {**LOGIN, "password": "b" * 43}, STAFF, HOST, LOGIN]:
        client = engine.request.new_context(ignore_https_errors=True, http_credentials=login)
        for path in ["", *private, "api/desk", "api/confirm", "api/roster", "api/draw", "api/reset", "api/withdraw"]:
            desk = path in ["checkin", "desk.js", "desk.css", "api/desk", "api/confirm"]
            response = client.get(f"{ORIGIN}/{path}")
            assert "no-store" in response.headers["cache-control"]
            if login not in [LOGIN, HOST, STAFF]:
                assert response.status == 401 and not response.body()
            elif (login == HOST and desk) or (login == STAFF and not desk):
                assert response.status == 403 and not response.body()
                assert client.post(f"{ORIGIN}/{path}", headers=HEADERS, data={}).status == 403
            else:
                assert response.status == (405 if path.startswith("api/") else 200)
        if login == LOGIN:
            for headers in [{}, {"Origin": "https://example.invalid"}, {**HEADERS, "Content-Type": "text/plain"}]:
                assert client.post(ORIGIN + "/api/desk", headers=headers, data={}).status == 403
            assert client.post(ORIGIN + "/api/draw", headers=HEADERS, data={"a": "a"*1100}).status == 413
        client.dispose()


def capture(page, name, width):
    if environ.get("PREVIEW_DIR"):
        page.screenshot(path=Path(environ["PREVIEW_DIR"]) / f"{name}-{width}.png", full_page=True)


def check_draw(browser, width, height):
    errors = []

    def device(login):
        ctx = browser.new_context(ignore_https_errors=True, http_credentials=login,
                                  viewport={"width": width, "height": height})
        ctx.set_default_timeout(9000)
        ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(ORIGIN + "/") else r.abort())
        ctx.on("page", lambda p: p.on("pageerror", lambda e: errors.append(str(e))))
        return ctx

    host, staff, second = device(LOGIN), device(STAFF), device(HOST)

    def api(path, **data):
        response = host.request.post(ORIGIN + "/api/" + path, headers=HEADERS, data=data)
        assert response.status == 200, (path, response.status)
        return response.json()

    roster = api("roster")
    assert roster["rehearsal"]
    api("reset", revision=roster["revision"], confirmed=True)
    for row in api("desk")["rows"]:
        if row["name"]:
            api("confirm", id=row["id"], version=row["version"], name=None, confirmed=True)
    page = host.new_page()
    assert page.goto(ORIGIN + "/").status == 200
    el = page.locator
    expect(el("#connection")).to_contain_text("待抽 0 人")
    expect(el("#start")).to_be_hidden()
    with host.expect_page() as popup:
        el("#open-desk").click()
    opened = popup.value
    expect(opened.locator("#stats")).to_contain_text("报名 4 人")
    assert opened.url == ORIGIN + "/checkin"
    opened.close()
    desk = staff.new_page()
    desk.goto(ORIGIN + "/checkin")
    d = desk.locator
    expect(d("#stats")).to_contain_text("报名 4 人")
    for view in [desk, page]:
        assert view.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert view.evaluate("Array.from(document.images).every(i => i.complete && i.naturalWidth > 0)")
        assert view.evaluate("!sessionStorage.length && !localStorage.length")
    names = ["测试甲", "测试乙", "测试丙", "测试甲同学"]

    def confirm(index, duplicate=False):
        d("#query").fill(f"890{index}")
        expect(d("li")).to_have_count(1)
        d("li button").click()
        if duplicate:
            d("#save").click()
            expect(d("#problem")).to_contain_text("重复")
            d("#name").fill(names[index])
        d("#save").click()
        expect(d("dialog")).to_be_hidden()
        d("#query").fill("")

    confirm(0)
    confirm(1)
    page.bring_to_front()
    expect(el("#counts")).to_contain_text("待抽 2 人", timeout=8500)
    capture(desk, "checkin", width)
    capture(page, "host", width)
    el("#start").click()
    confirm(0)
    el("#confirm").click()
    expect(el("#error")).to_contain_text("变动")
    el("#sync").click()
    expect(el("#counts")).to_contain_text("待抽 1 人")
    expect(el("#history li")).to_have_count(0)
    for i in range(2):
        if i:
            confirm(0)
            confirm(2)
            confirm(3, duplicate=True)
            desk.close()
            el("#sync").click()
            expect(el("#counts")).to_contain_text("待抽 3 人")
            el("#excluded").select_option(label=names[2])
            el("#remove").click()
            el("#confirm").click()
            expect(el("#connection")).to_contain_text("已移出 1 人")
        el("#start").click()
        el("#cancel").click()
        expect(el("#history li")).to_have_count(i)
        el("#start").click()
        el("#confirm").click()
        expect(el(".name-stream span").first).to_be_attached()
        assert el(".name-stream span").count() > 50
        assert el("#records").evaluate("e => e.inert")
        assert el("#checkin").evaluate("e => e.inert")
        capture(page, "drawing", width)
        el("#reveal").click()
        expect(el("#reveal")).to_be_hidden()
    winners = el("#history li span").all_text_contents()
    assert winners[1] == names[1] and winners[0] in [names[0], names[3]]
    page.reload()
    expect(el("#history li span")).to_have_text(winners)
    assert page.evaluate("!sessionStorage.length && !localStorage.length")
    other = second.new_page()
    other.goto(ORIGIN + "/")
    expect(other.locator("#history li span")).to_have_text(winners)
    expect(other.locator("#open-desk")).to_be_hidden()
    assert "尾号" not in other.locator("body").inner_text()
    with page.expect_download() as result:
        el("#export").click()
    text = result.value.path().read_text(encoding="utf-8-sig")
    assert all(n in text for n in winners) and "guest-" not in text
    page.route("**/api/draw", lambda route: (route.fetch(), route.abort()), times=1)
    el("#start").click()
    el("#confirm").click()
    expect(el("#error")).to_contain_text("结果待核对")
    expect(el("#start")).to_be_disabled()
    el("#sync").click()
    expect(el("#history li span")).to_have_count(3)
    expect(el("#start")).to_be_hidden()
    el("#reset").click()
    el("#confirm").click()
    expect(el("#counts")).to_contain_text("待抽 4 人")
    expect(el("#history li")).to_have_count(0)
    assert not errors, errors
    # Exercise the actual Worker and local D1 concurrently, not just the SQLite adapter.
    race = page.evaluate("""async () => {
        const post = (path, data = {}) => fetch('/api/' + path, {
            method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
        });
        const {revision} = await (await post('roster')).json();
        const submit = () => post('draw', {
            revision, count: 2, prize: '幸运奖', requestId: crypto.randomUUID()
        });
        const statuses = (await Promise.all([submit(), submit()])).map(r => r.status).sort();
        const {rounds, pool} = await (await post('roster')).json();
        return {statuses, rounds: rounds.length, remaining: pool.length};
    }""")
    assert race == {"statuses": [200, 409], "rounds": 1, "remaining": 2}, race
    api("reset", revision=api("roster")["revision"], confirmed=True)
    for ctx in [host, staff, second]:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as engine:
        check_access(engine)
        print("access boundary ok", flush=True)
        edge = engine.chromium.launch(channel="msedge")
        for viewport in [(390, 844), (1440, 900)]:
            check_draw(edge, *viewport)
            print("draw", viewport[0], "ok", flush=True)
        edge.close()
