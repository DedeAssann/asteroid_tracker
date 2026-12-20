"""Desktop and touch smoke tests against generated SYNTHETIC fixtures."""
import os
from playwright.sync_api import sync_playwright, expect

URL = os.getenv("EXPLORER_URL", "http://127.0.0.1:4173/asteroid_tracker/")

def run(browser, touch):
    page = browser.new_page(viewport={"width": 390, "height": 844} if touch
                            else {"width": 1366, "height": 768},
                            is_mobile=touch, has_touch=touch)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    nav = page.get_by_role("region", name="Asteroid selection")
    expect(nav).to_be_visible(timeout=20000)
    expect(nav).to_contain_text("2 objects")
    expect(page.get_by_text("No common verified epoch")).to_have_count(0)
    second = nav.get_by_role("button", name="SYNTHETIC TEST 900002")
    second.click()
    expect(second).to_have_attribute("aria-pressed", "true")
    view = page.get_by_label("Overview viewing scale")
    expect(view).to_have_value("near-earth")
    view.select_option("heliocentric")
    expect(page.locator(".multi-timeline")).to_contain_text("Sun-centered display")
    view.select_option("near-earth")
    expect(page.locator(".multi-timeline")).to_contain_text("Earth-centered display")
    epoch = page.get_by_label("Shared TDB epoch")
    epoch.fill("5")
    expect(epoch).to_have_value("5")
    isolate = nav.get_by_role("button", name="Isolate")
    isolate.click()
    expect(nav.get_by_role("button", name="Show all")).to_have_attribute("aria-pressed", "true")
    nav.get_by_role("button", name="Focus", exact=True).click()
    nav.get_by_role("button", name="Return to overview").click()
    expect(nav.get_by_role("button", name="Isolate")).to_have_attribute("aria-pressed", "false")
    page.get_by_role("button", name="Single-object inspector").click()
    expect(page.get_by_role("button", name="Multi-object overview")).to_be_visible(timeout=10000)
    page.get_by_role("button", name="Multi-object overview").click()
    expect(nav).to_be_visible(timeout=10000)
    assert not errors, errors
    page.close()

with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--enable-unsafe-swiftshader"])
    run(browser, False)
    run(browser, True)
    browser.close()
