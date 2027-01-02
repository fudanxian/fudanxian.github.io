"""Exercise the real Pages files with an intercepted HTTPS inbox; no external requests."""
from os import environ
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1] / "docs"
SITE = "https://fudanxian.github.io"
PRODUCTION = "https://fudanxian-registration.zhaokaipeter.workers.dev"
INBOX = "https://inbox.example.invalid"


def check(browser, width, height, enabled):
    page = browser.new_page(viewport={"width": width, "height": height})
    requests = []
    errors = []
    page.on("download", lambda _: errors.append("unexpected download"))
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("console", lambda msg: errors.append(msg.text)
            if msg.type == "error" and "503" not in msg.text else None)

    def intercept(route):
        req = route.request
        if req.url == INBOX + "/register" and enabled:
            headers = {"Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Methods": "POST",
                       "Access-Control-Allow-Headers": "Content-Type"}
            if req.method == "OPTIONS":
                return route.fulfill(status=204, headers=headers)
            assert req.method == "POST" and "cookie" not in req.headers and "authorization" not in req.headers
            requests.append(req.post_data_json)
            if len(requests) == 1:
                return route.fulfill(status=503, headers=headers)
            return route.fulfill(status=200, json={"status": "received"}, headers=headers)
        if not req.url.startswith(SITE + "/") or req.method != "GET":
            errors.append("unexpected destination")
            return route.abort()
        path = (ROOT / urlsplit(req.url).path.lstrip("/")).resolve()
        assert path.is_relative_to(ROOT)
        if path.name == "registration.html":
            html = path.read_text(encoding="utf-8")
            assert f"connect-src {PRODUCTION};" in html
            assert f'name="registration-endpoint" content="{PRODUCTION}/register"' in html
            if enabled:
                html = html.replace(PRODUCTION, INBOX)
            else:
                html = html.replace("connect-src " + PRODUCTION, "connect-src 'none'")
                html = html.replace(f'content="{PRODUCTION}/register"', 'content=""')
            assert PRODUCTION not in html
            return route.fulfill(content_type="text/html; charset=utf-8", body=html)
        return route.fulfill(path=path)

    page.context.route("**/*", intercept)
    page.goto(SITE + "/registration.html")
    el = page.locator
    preview = el("form button[type=submit]")

    def capture(name):
        if environ.get("PREVIEW_DIR"):
            page.screenshot(path=Path(environ["PREVIEW_DIR"]) / f"{name}-{width}.png")

    def verify_receipt():
        expect(el("#receipt-title")).to_be_visible()
        expect(el("#receipt-title")).to_have_text("已收到登记")
        expect(el("#receipt-title")).to_be_focused()
        expect(el("#receipt")).to_contain_text("首次")
        expect(el("form")).to_be_hidden()
        expect(el("dialog")).to_be_hidden()
        expect(el("dialog dl")).to_be_empty()
        expect(el("#contact")).to_have_value("")
        expect(el("#person")).to_have_value("")
        expect(el(".contact-note")).to_be_visible()
        page.keyboard.press("Escape")
        expect(el("#receipt")).to_be_in_viewport()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    expect(preview).to_have_count(1)
    expect(preview).to_have_text("预览登记单")
    expect(el("#receipt")).to_be_hidden()
    attend = el("#attend")
    draw_yes = el("[name=draw][value=yes]")
    draw_no = el("[name=draw][value=no]")
    draw_preview = el('dialog dt:text-is("抽奖意愿") + dd')
    expect(attend).to_be_checked()
    expect(el("#event")).to_be_visible()
    expect(el(".options label")).to_have_text(["参加", "不参加"])
    expect(draw_yes).to_be_checked()
    expect(el("#draw-status")).to_contain_text("签到时")
    draw_no.check()
    attend.uncheck()
    expect(el("#event")).to_be_hidden()
    el("button[type=reset]").click()
    expect(attend).to_be_checked()
    expect(el("#event")).to_be_visible()
    expect(draw_yes).to_be_checked()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    visible = el("body").inner_text()
    for text in ["保存到本机", "登记资料的使用与保管", "Cloudflare", "GitHub", "长期保留", "活动结束后删除", "同一联系方式"]:
        assert text not in visible
    account = "fudandaxuexiaoyouhui"
    expect(el("#account-id")).to_have_text(account)
    expect(el(".contact-note")).to_contain_text("更正、撤回")
    actions = el("form .actions").bounding_box()
    assert el(".contact-note").bounding_box()["y"] >= actions["y"] + actions["height"]
    el("#person").fill("测试甲")
    el("#contact").fill("+86 123-4567-8900")
    with page.expect_popup() as popup:
        page.get_by_role("link", name="隐私说明").click()
    privacy = popup.value
    expect(privacy).to_have_url(SITE + "/privacy.html")
    expect(privacy.locator("#account-id")).to_have_text(account)
    for text in ["长期保存", "会后删除", "按来宾处理", "一名负责人", "更正或撤回", "Cloudflare D1"]:
        expect(privacy.locator("main")).to_contain_text(text)
    expect(privacy.locator("main")).not_to_contain_text("GitHub")
    assert privacy.evaluate("!window.opener && document.documentElement.scrollWidth <= innerWidth")
    privacy.close()
    expect(el("#person")).to_have_value("测试甲")
    expect(el("#contact")).to_have_value("+86 123-4567-8900")
    el("#contact").press("Enter")
    expect(el("#summary-title")).to_be_focused()
    page.keyboard.press("Enter")
    expect(el("dialog")).to_be_visible()
    expect(el("#save")).to_have_text("确认提交")
    expect(el("dialog dl")).to_contain_text("嘉年华")
    expect(draw_preview).to_have_text("参加")
    expect(el("dialog dl")).not_to_contain_text("资料保留")
    expect(el("#receipt")).to_be_hidden()
    assert not requests
    el("#back").click()
    expect(el("#person")).to_have_value("测试甲")
    attend.uncheck()
    assert not el("form").evaluate("e => e.checkValidity()")
    el("#contact").clear()
    el("#affiliation").select_option("yes")
    el("[name=department]").fill("测试院系")
    assert not el("form").evaluate("e => e.checkValidity()")
    el("#contact").fill("+86 123-4567-8900")
    preview.click()
    expect(el("dialog")).to_be_visible()
    expect(el("dialog dl")).to_contain_text("测试院系")
    expect(el("dialog dl")).not_to_contain_text("嘉年华")
    expect(el("dialog dl")).not_to_contain_text("抽奖意愿")
    expect(el("dialog dl")).not_to_contain_text("资料保留")
    assert not requests
    if not enabled:
        expect(el("#availability")).to_have_text("暂未开放提交")
        expect(el("#save")).to_be_disabled()
        expect(el("#save-status")).to_contain_text("仅可预览")
    else:
        expect(el("#availability")).to_be_hidden()
        expect(el("#save-status")).to_contain_text("尚未提交")
        assert el("dialog").evaluate("e => e.scrollWidth <= e.clientWidth && e.scrollTop === 0")
        capture("review")
        el("#save").click()
        expect(el("#save-status")).to_contain_text("暂时无法确认")
        expect(el("#receipt")).to_be_hidden()
        expect(el("dialog dl")).to_contain_text("测试院系")
        assert el("#contact").input_value() == "+86 123-4567-8900"
        assert {"attend", "role", "draw", "companion", "remarks"}.isdisjoint(requests[0])
        assert requests[0]["department"] == "测试院系"
        el("#save").evaluate("e => {e.click(); e.click()}")
        verify_receipt()
        capture("receipt")
        assert len(requests) == 2 and requests[0] == requests[1]
        assert page.evaluate("!sessionStorage.length && !localStorage.length")
        page.get_by_role("link", name="为他人登记").click()
        expect(el("#receipt")).to_be_hidden()
        expect(el("#contact")).to_have_value("")
        expect(attend).to_be_checked()
        expect(draw_yes).to_be_checked()
        el("#person").fill("测试乙")
        el("#affiliation").select_option("no")
        el("#contact").fill("12345678901")
        el("[name=role]").select_option("校友亲属")
        assert not el("form").evaluate("e => e.checkValidity()")
        el("[name=remarks]").fill("父亲")
        preview.click()
        expect(el("dialog dl")).to_contain_text("父亲")
        expect(el("dialog dl")).not_to_contain_text("资料保留")
        expect(el("#receipt")).to_be_hidden()
        el("#back").click()
        el("[name=remarks]").fill("母亲")
        preview.click()
        expect(el("dialog dl")).to_contain_text("母亲")
        expect(el("dialog dl")).not_to_contain_text("父亲")
        capture("review-event")
        assert len(requests) == 2
        el("#save").click()
        verify_receipt()
        assert len(requests) == 3 and "department" not in requests[2]
        assert requests[2]["remarks"] == "母亲" and requests[2]["attend"] == "on" and requests[2]["draw"] == "yes"
        page.get_by_role("link", name="为他人登记").click()
        el("#person").fill("测试丙")
        el("#contact").fill("12345678902")
        el("#affiliation").select_option("yes")
        draw_no.check()
        attend.uncheck()
        attend.check()
        expect(draw_no).to_be_checked()
        expect(el("#draw-status")).to_contain_text("不参加抽奖")
        preview.click()
        expect(draw_preview).to_have_text("不参加")
        # The payload must match the preview even if autofill changes an underlying field.
        el("#person").evaluate("e => e.value = '测试改名'")
        el("#save").click()
        verify_receipt()
        assert len(requests) == 4 and requests[3]["attend"] == "on" and requests[3]["draw"] == "no"
        assert requests[3]["person"] == "测试丙"
        expect(el("#receipt")).to_be_visible()
        expect(draw_yes).to_be_checked()
        assert not any(account in str(req) or "资料保留" in str(req) for req in requests)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.evaluate("!sessionStorage.length && !localStorage.length")
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    with sync_playwright() as engine:
        edge = engine.chromium.launch(channel="msedge")
        local = edge.new_page(offline=True)
        local.goto((ROOT / "registration.html").as_uri())
        expect(local.locator("#availability")).to_have_text("暂未开放提交")
        expect(local.locator("#save")).to_be_disabled()
        expect(local.locator("#attend")).to_have_attribute("required", "")
        local.close()
        check(edge, 390, 844, False)
        for w, h in [(320, 720), (390, 844), (768, 920), (1440, 900)]:
            check(edge, w, h, True)
            print("registration", w, "ok", flush=True)
        edge.close()
