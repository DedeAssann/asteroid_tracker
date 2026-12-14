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
    moon = page.locator(".tag.moon")
    expect(moon).to_be_visible(timeout=15000)
    center = moon.evaluate("el => [el.parentElement.style.left, el.parentElement.style.top]")
    page.get_by_text("Lunar reference", exact=True).click()
    path = page.get_by_role("checkbox", name="Horizons Moon path")
    path.uncheck()
    page.get_by_role("checkbox", name="1 LD ring").check()
    expect(page.locator(".ring-caption")).to_contain_text("schematic ecliptic ring")
    expect(moon).to_be_visible()
    path.check()
    arc = page.get_by_role("checkbox", name="Independent arc (Earth view)")
    arc.check()
    expect(page.locator(".ring-caption").last).to_contain_text("Independent lunar arc")
    arc.uncheck()
    assert center == moon.evaluate("el => [el.parentElement.style.left, el.parentElement.style.top]")
    if touch:
        page.get_by_role("button", name="Scene objects").tap()
        screenshot(page, "orbit-explorer-045-mobile.png")
        page.get_by_role("button", name="Scene objects").tap()
    page.get_by_role("button", name="Moon", exact=True).click()
    if touch:
        page.get_by_role("button", name="Inspector").tap()
    expect(page.locator("#inspector h2")).to_have_text("Moon")
    expect(page.locator("#inspector")).to_contain_text("Lunar center · 301")
    expect(page.get_by_text("Instantaneous Earth–Moon")).to_be_visible()
    expect(page.get_by_text("Asteroid–Moon separation")).to_be_visible()
    page.get_by_text("Moon ephemeris", exact=True).click()
    expect(page.locator("#inspector")).to_contain_text("SHA-256")
    if not touch:
        screenshot(page, "orbit-explorer-045-desktop.png")
    page.get_by_role("button", name="Focus selected").click()
    expect(moon).to_be_visible()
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
