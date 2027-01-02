"""Local HTTPS Wrangler only. The demo login is not a deployment credential."""
from os import environ
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ORIGIN = "https://127.0.0.1:8917"
LOGIN = {"username": "demo", "password": "a" * 43, "origin": ORIGIN}
PAGES = Path(__file__).resolve().parents[1] / "docs"
PRIVATE = ["draw.html", "draw.js", "draw-stage.js", "download.js", "draw.css", "roster.js"]
DESK = "http://127.0.0.1:8918"
KEY = "carnival:2027-01-10:draw"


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
    desk = engine.request.new_context()
    for path in ["view", "roster", "refresh", "confirm"]:
        assert desk.get(f"{DESK}/{path}").status == 403
        assert desk.post(f"{DESK}/{path}", data={}, headers={"Origin": DESK}).status == 403
        assert desk.post(f"{DESK}/{path}", data={}, headers={
            "Origin": ORIGIN, "Authorization": "Bearer demo"}).status == 403
    desk.dispose()


def capture(page, name, width):
    if environ.get("PREVIEW_DIR"):
        page.screenshot(path=Path(environ["PREVIEW_DIR"]) / f"{name}-{width}.png", full_page=True)


def check_draw(browser, width, height):
    context = browser.new_context(ignore_https_errors=True, http_credentials=LOGIN,
                                  viewport={"width": width, "height": height})
    page = context.new_page()
    page.set_default_timeout(7000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("response", lambda r: errors.append(r.status) if r.status >= 400 and r.status != 401 else None)

    def local_only(route):
        if route.request.method == "GET" and route.request.url.startswith(ORIGIN + "/"):
            return route.continue_()
        if route.request.url.startswith(DESK + "/"):
            return route.continue_()
        errors.append("unexpected external or non-GET request")
        return route.abort()

    context.route("**/*", local_only)
    assert page.goto(ORIGIN + "/").status == 200
    el = page.locator
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("Array.from(document.images).every(i => i.complete && i.naturalWidth > 0)")
    expect(el("#entry")).to_be_hidden()
    expect(el("#start")).to_be_hidden()
    expect(el("#checkin")).to_be_visible()
    other = context.new_page()
    other.goto(ORIGIN + "/")
    expect(other.locator("#error")).to_contain_text("已有主持人页面")
    expect(other.locator("#checkin")).to_be_hidden()
    other.close()
    with page.expect_popup() as popup:
        el("#open-desk").click()
    desk = popup.value
    desk.set_default_timeout(7000)
    desk.on("pageerror", lambda e: errors.append(str(e)))
    d = desk.locator
    d("#code").fill("demo")
    d("#login button").click()
    expect(d("#stats")).to_contain_text("报名 4 人")
    assert desk.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert desk.evaluate("!sessionStorage.length && !localStorage.length")
    assert "12345678900" not in d("body").inner_text()
    for remove in d("#rows button:text-is('撤销签到')").all()[::-1]:
        remove.click()
        d("#save").click()
    expect(el("#connection")).to_contain_text("待抽 0 人")
    expect(el("#start")).to_be_hidden()
    names = ["测试甲", "测试乙", "测试丙", "测试甲同学"]

    def confirm(index, duplicate=False):
        desk.bring_to_front()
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
        page.bring_to_front()

    confirm(0)
    expect(el("#counts")).to_contain_text("待抽 1 人")
    confirm(1)
    expect(el("#counts")).to_contain_text("待抽 2 人")
    capture(desk, "checkin", width)
    capture(page, "checkin-host", width)
    el("#start").click()
    confirm(0)  # revoke while the host is deciding
    el("#confirm").click()
    expect(el("#counts")).to_contain_text("待抽 1 人")
    expect(el("#history li")).to_have_count(0)
    assert "尾号" not in page.evaluate("JSON.stringify(sessionStorage)")
    assert "测试甲" not in page.evaluate("JSON.stringify(sessionStorage)")
    for i in range(2):
        if i:
            confirm(0)
            confirm(2)
            confirm(3, duplicate=True)
            expect(el("#counts")).to_contain_text("待抽 3 人")
            el("#excluded").select_option(label=names[2])
            el("#remove").click()
            el("#confirm").click()
            expect(el("#counts")).to_contain_text("待抽 2 人")
            d("#refresh").click()
            expect(d("#stats")).to_contain_text("已签到 4 人")
            expect(el("#start")).to_be_enabled()
            el("#sync").click()
            expect(el("#connection")).to_contain_text("已移出 1 人")
        page.bring_to_front()
        expect(el("#start")).to_be_enabled()
        el("#start").click()
        expect(el("dialog")).to_be_visible()
        el("#cancel").click()
        expect(el("#history li")).to_have_count(i)
        el("#start").click()
        el("#confirm").click()
        expect(el(".name-stream")).to_be_visible()
        assert el("#checkin").evaluate("e => e.inert")
        assert el("#records").evaluate("e => e.inert")
        el("#reveal").click()
        expect(el("#reveal")).to_be_hidden()
    winners = el("#history li span").all_text_contents()
    assert winners[1] == names[1] and winners[0] in [names[0], names[3]]
    page.reload()
    expect(el("#history li span")).to_have_text(winners)
    expect(el("#connection")).to_contain_text("待抽 1 人", timeout=8000)
    expect(el("#excluded option")).to_have_count(2)
    with page.expect_download() as result:
        el("#export").click()
    text = result.value.path().read_text(encoding="utf-8-sig")
    assert all(n in text for n in winners) and "guest-" not in text
    desk.close()
    expect(el("#start")).to_be_disabled()
    el("#reset").click()
    el("#confirm").click()
    expect(el("#checkin")).to_be_visible()
    assert page.evaluate("!sessionStorage.length && !localStorage.length")
    page.evaluate("""key => sessionStorage.setItem(key, JSON.stringify({
        pool: ['FD-0001'], rounds: [{prize:'幸运奖', tickets:['FD-0002']}]}))""", KEY)
    page.reload()
    el("#tickets").evaluate("""(field, names) => {
        const data = new DataTransfer();
        data.setData('text/plain', names);
        field.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data}));
    }""", "测试甲\tFD-0001\n测试乙\tFD-0002")
    el("#entry button").click()
    el("#confirm").click()
    expect(el("#history li span")).to_have_text("测试乙")
    expect(el("#checkin")).to_be_hidden()
    expect(el("#start")).to_be_hidden()
    page.add_init_script("""Storage.prototype.setItem = function() {throw new Error('no storage')}""")
    page.evaluate("key => sessionStorage.removeItem(key)", KEY)
    page.reload()
    with page.expect_popup() as popup:
        el("#open-desk").click()
    retry = popup.value
    retry.locator("#code").fill("demo")
    retry.locator("#login button").click()
    expect(el("#error")).to_contain_text("无法保存")
    expect(el("#start")).to_be_hidden()
    retry.close()
    page.evaluate("key => {delete Storage.prototype.setItem; sessionStorage[key] = 'invalid'}", KEY)
    page.reload()
    expect(el("#error")).to_contain_text("暂停抽奖")
    expect(el("#checkin")).to_be_hidden()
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
