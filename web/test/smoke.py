"""Optional desktop and mobile checks against a running Vite preview of the demo."""

import os
from playwright.sync_api import sync_playwright, expect

URL = os.getenv("EXPLORER_URL", "http://localhost:4173/asteroid_tracker/")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"),
                                 args=["--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1360, "height": 820})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.goto(URL)
    expect(page.locator(".tag.sun")).to_be_visible(timeout=15000)
    page.locator("nav .earth").click()
    expect(page.locator("aside h2")).to_have_text("Earth")
    page.locator(".focus").click()
    page.mouse.move(620, 340)
    page.mouse.wheel(0, -120)
    page.mouse.down()
    page.mouse.move(660, 380, steps=4)
    page.mouse.up()
    page.wait_for_timeout(1200)
    # The projected origin stays put after scrubbing and changing selection.
    sun = page.locator(".tag.sun")
    def origin():
        return sun.evaluate("el => [el.parentElement.style.left,el.parentElement.style.top]")
    before = origin()
    page.locator("nav .asteroid").click()
    page.get_by_title("Toggle data panel").click()
    page.get_by_label("Next sample").click()
    expect(page.get_by_role("slider")).to_have_value("76")
    page.wait_for_timeout(500)
    after = origin()
    assert all(abs(float(a[:-1])-float(b[:-1])) < .1 for a, b in zip(before, after)), (before, after)
    page.get_by_text("Reset view").click()
    page.get_by_label("Samples per second").select_option("8")
    page.get_by_role("slider").press("End")
    page.get_by_label("Previous sample").click()
    page.get_by_label("Play", exact=True).click()
    expect(page.get_by_role("slider")).to_have_value("150")
    expect(page.get_by_label("Play", exact=True)).to_be_visible()
    page.set_viewport_size({"width": 390, "height": 844})
    page.reload()
    expect(page.locator(".tag.earth")).to_be_visible()
    assert page.locator("nav").evaluate("el=>el.scrollWidth <= el.clientWidth")
    assert not errors, errors
    page.route("**/demo.json", lambda route: route.fulfill(body="tampered"))
    page.reload()
    expect(page.get_by_role("status")).to_contain_text("SHA-256 mismatch")
    fallback = browser.new_page()
    fallback.add_init_script("HTMLCanvasElement.prototype.getContext = () => null")
    fallback.goto(URL)
    expect(fallback.get_by_role("status")).to_contain_text("3D rendering unavailable")
    expect(fallback.locator("aside")).to_contain_text("Relative speed")
    browser.close()
