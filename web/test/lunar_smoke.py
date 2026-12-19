"""Browser checks for the mocked archive produced by tests/test_lunar.py."""

import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def screenshot(page, name):
    destination = os.getenv("EXPLORER_SCREENSHOTS")
    if destination:
        # The fixture exercises the production receipt structure. Make its
        # mocked source explicit in the published screenshots.
        badge = page.locator(".badge")
        text = badge.inner_text()
        badge.evaluate("(el) => { el.textContent = 'Synthetic test fixture'; }")
        page.screenshot(path=str(Path(destination) / name))
        badge.evaluate("(el, text) => { el.textContent = text; }", text)


def verify(url, chromium, touch):
    viewport = {"width": 390, "height": 844} if touch else {"width": 1366, "height": 768}
    page = chromium.new_page(viewport=viewport, is_mobile=touch, has_touch=touch)
    page.goto(url)
    expect(page.locator(".badge")).to_have_text("JPL Horizons")
    if touch:
        page.get_by_role("button", name="Scene objects").tap()
    page.get_by_role("button", name="Near-Earth view").click()
    expect(page.locator(".scale-note")).to_contain_text("Earth-centered")
    anchor = page.locator('[data-body="moon"]')
    moon = page.locator(".tag.moon")
    expect(anchor).to_have_attribute("data-on-screen", "true", timeout=15000)
    expect(moon).to_be_hidden()
    center = anchor.evaluate("el => [el.style.left, el.style.top]")
    epoch = page.locator(".epoch").inner_text()
    page.get_by_text("Lunar reference", exact=True).click()
    path = page.get_by_role("checkbox", name="Horizons Moon path")
    path.uncheck()
    page.get_by_role("checkbox", name="1 LD ring").check()
    expect(page.locator(".ring-caption")).to_contain_text("schematic ecliptic ring")
    path.check()
    arc = page.get_by_role("checkbox", name="Independent arc (Earth view)")
    arc.check()
    expect(page.locator(".ring-caption").last).to_contain_text("Independent lunar arc")
    page.get_by_text("Scene display", exact=True).click()
    sizes = page.get_by_label("Body sizes")
    expect(sizes).to_have_value("enhanced")
    sizes.select_option("physical")
    expect(page.locator(".scale-note")).to_contain_text("Physical body sizes")
    assert center == anchor.evaluate("el => [el.style.left, el.style.top]")
    assert epoch == page.locator(".epoch").inner_text()

    def screen_position():
        return anchor.evaluate("""el => {
            const rect = el.parentElement.getBoundingClientRect();
            return [rect.left + parseFloat(el.style.left) * rect.width / 100, rect.top + parseFloat(el.style.top) * rect.height / 100];
        }""")

    objects = page.get_by_role("button", name="Scene objects")
    objects.click()
    x, y = screen_position()
    if touch:
        page.touchscreen.tap(x + 9, y)
        expect(moon).to_be_hidden()
        page.get_by_role("button", name="Inspector").tap()
    else:
        page.mouse.move(x + 9, y)
        expect(moon).to_be_visible()
        expect(page.locator("#inspector h2")).not_to_have_text("Moon")
        page.mouse.move(2, 2)
        expect(moon).to_be_hidden()
        page.mouse.click(x + 9, y)
    expect(page.locator("#inspector h2")).to_have_text("Moon")
    expect(page.locator("#inspector")).to_contain_text("Lunar center · 301")
    expect(page.get_by_text("Instantaneous Earth–Moon")).to_be_visible()
    expect(page.get_by_text("Asteroid–Moon separation")).to_be_visible()
    page.get_by_text("Moon ephemeris", exact=True).click()
    expect(page.locator("#inspector")).to_contain_text("SHA-256")

    if touch:
        page.get_by_role("button", name="Inspector").tap()
        objects.tap()
        sizes.select_option("enhanced")
        expect(page.locator(".scale-note")).to_contain_text("Body sizes exaggerated")
        objects.tap()
        screenshot(page, "orbit-explorer-045-mobile.png")
    else:
        page.mouse.move(x, y)
        expect(moon).to_be_visible()
        screenshot(page, "orbit-explorer-045-desktop.png")

    objects.click()
    expect(page.get_by_role("button", name="Moon", exact=True)).to_have_attribute("aria-pressed", "true")
    page.get_by_role("button", name="Focus selected").click()
    if touch:
        objects.tap()
    expect(anchor).to_have_attribute("data-on-screen", "true")
    page.get_by_label("Next sample").click()
    expect(page.locator(".epoch")).to_contain_text("2461043.500000000")
    if not touch:
        page.route("**/datasets/*.json", lambda route: route.fulfill(body="tampered Moon bytes"))
        page.reload()
        expect(page.get_by_role("status")).to_contain_text("SHA-256 mismatch")
        expect(page.locator(".tag.moon")).to_have_count(0)
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"),
                                     args=["--enable-unsafe-swiftshader"])
        url = os.getenv("EXPLORER_URL", "http://localhost:4173/asteroid_tracker/")
        for touch in (False, True):
            verify(url, browser, touch)
        browser.close()
