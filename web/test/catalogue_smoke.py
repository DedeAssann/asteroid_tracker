"""Browser integration for the two mocked exports in test_orbit_export.py."""

import os

from playwright.sync_api import expect, sync_playwright

url = os.getenv("EXPLORER_URL", "http://localhost:4173/asteroid_tracker/")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM"),
                                 args=["--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1366, "height": 768})
    acquisitions = []
    page.on("request", lambda request: acquisitions.append(request.url) if "/datasets/" in request.url else None)
    page.goto(url)
    expect(page.locator("#inspector h2")).to_have_text("001")
    assert len(acquisitions) == 1
    page.get_by_text("Catalogue", exact=True).click()
    page.get_by_label("Search designation or SPK ID").fill("2000002")
    page.get_by_role("button", name="Synthetic 002 · 2000002").click()
    expect(page.locator("#inspector h2")).to_have_text("Synthetic 002")
    expect(page.get_by_role("slider")).to_have_attribute("max", "1")
    assert len(acquisitions) == 2

    page.get_by_role("button", name="Scientific analysis").click()
    page.get_by_text("CAD encounters (2)").click()
    page.get_by_role("button", name="Jump to nearest sample").click()
    expect(page.get_by_role("slider")).to_have_value("1")
    expect(page.get_by_text("Additional verified Horizons data required.", exact=False)).to_be_visible()
    page.get_by_role("button", name="Jump to sampled minimum").click()
    expect(page.get_by_role("slider")).to_have_value("0")
    page.get_by_text("SBDB orbital profile").click()
    expect(page.get_by_text("a · Semi-major axis")).to_be_visible()

    page.route("**/datasets/*.json", lambda route: route.fulfill(body="tampered"))
    page.get_by_text("Catalogue", exact=True).click()
    page.get_by_role("button", name="001 · 2000001", exact=False).first.click()
    expect(page.get_by_role("status")).to_contain_text("SHA-256 mismatch")
    expect(page.locator("#inspector")).to_have_count(0)
    browser.close()
