"""Desktop and touch smoke tests against generated SYNTHETIC fixtures."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

URL = os.getenv("EXPLORER_URL", "http://127.0.0.1:4173/asteroid_tracker/")
CAPTURES = Path("web/test/visual-captures")
CAPTURES.mkdir(parents=True, exist_ok=True)

def capture(page, name, touch):
    page.screenshot(path=str(CAPTURES / (("mobile-" if touch else "desktop-") + name + ".png")))

def run(browser, touch):
    page = browser.new_page(viewport={"width": 390, "height": 844} if touch
                            else {"width": 1366, "height": 768},
                            is_mobile=touch, has_touch=touch)
    errors = []
    phase = ["page-load"]
    page.on("pageerror", lambda e: errors.append(f"{phase[0]}: {e}\n{e.stack}"))
    texture = page.request.get(URL + "textures/earth-day-4k.jpg")
    assert texture.ok and "image/jpeg" in texture.headers.get("content-type", ""), "Bundled Earth globe texture unavailable"
    normal_texture = page.request.get(URL + "textures/earth-normal-2k.jpg")
    assert normal_texture.ok and "image/jpeg" in normal_texture.headers.get("content-type", ""), "Bundled Earth normal texture unavailable"
    moon_texture = page.request.get(URL + "textures/moon-surface-2k.jpg")
    assert moon_texture.ok and "image/jpeg" in moon_texture.headers.get("content-type", ""), "Bundled Moon texture unavailable"
    sun_texture = page.request.get(URL + "textures/sun-surface-2k.jpg")
    assert sun_texture.ok and "image/jpeg" in sun_texture.headers.get("content-type", ""), "Bundled Sun texture unavailable"
    page.goto(URL)
    # Home must remain immersive, with science panels absent.
    expect(page.get_by_role("region", name="Explorer introduction")).to_be_visible(timeout=20000)
    expect(page.get_by_role("region", name="Asteroid selection")).to_have_count(0)
    expect(page.get_by_role("button", name="Explore Earth encounters")).to_be_visible()
    page.wait_for_timeout(1600)
    capture(page, "home", touch)
    page.get_by_role("button", name="Explore Earth encounters").click()
    nav = page.get_by_role("region", name="Asteroid selection")
    expect(nav).to_be_visible(timeout=10000)
    expect(page.locator(".atlas-lighting-control")).to_have_count(0)
    expect(page.get_by_role("button", name="Expand timeline")).to_have_attribute("aria-expanded", "false")
    expect(page.get_by_label("Shared TDB epoch")).to_have_count(0)
    if touch:
        # Chrome DevTools touch injection drives the real browser input pipeline,
        # not JS-dispatched fake mouse events.
        canvas = page.locator(".universe canvas")
        expect(canvas).to_be_visible()
        page.wait_for_timeout(350)
        box = canvas.bounding_box()
        assert box
        x, y = box["x"] + box["width"] * .52, box["y"] + box["height"] * .58
        cdp = page.context.new_cdp_session(page)
        initial = canvas.get_attribute("data-camera-position")
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart",
          "touchPoints": [{"x": x, "y": y, "id": 1}]})
        for i in range(1, 8):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove",
              "touchPoints": [{"x": x + 12 * i, "y": y + 3 * i, "id": 1}]})
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(400)
        assert initial != canvas.get_attribute("data-camera-position"), "One-finger orbit inactive"
        before_pan = canvas.get_attribute("data-camera-target")
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [
          {"x": x - 25, "y": y, "id": 2}, {"x": x + 25, "y": y, "id": 3}]})
        for i in range(1, 8):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [
              {"x": x - 25 + i * 7, "y": y + i * 8, "id": 2},
              {"x": x + 25 + i * 7, "y": y + i * 8, "id": 3}]})
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(400)
        assert before_pan != canvas.get_attribute("data-camera-target"), "Two-finger pan inactive"
        before_pinch = canvas.get_attribute("data-camera-position")
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [
          {"x": x - 25, "y": y, "id": 4}, {"x": x + 25, "y": y, "id": 5}]})
        for i in range(1, 8):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [
              {"x": x - 25 - i * 6, "y": y, "id": 4},
              {"x": x + 25 + i * 6, "y": y, "id": 5}]})
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(350)
        assert before_pinch != canvas.get_attribute("data-camera-position"), "Two-finger pinch zoom inactive"
        cdp.detach()
        capture(page, "mobile-touch-navigation", touch)
        page.get_by_role("button", name="Reset camera view").click()
        page.wait_for_timeout(1000)
    # Actual browser gestures, with real OrbitControls camera-state changes.
    if not touch:
        canvas = page.locator(".universe canvas")
        expect(canvas).to_be_visible()
        page.wait_for_timeout(400)
        box = canvas.bounding_box()
        assert box
        x, y = box["x"] + box["width"] * .52, box["y"] + box["height"] * .66
        page.mouse.move(x, y)
        before_position = canvas.get_attribute("data-camera-position")
        page.mouse.down(button="left")
        page.mouse.move(x + 95, y + 33, steps=12)
        page.mouse.up(button="left")
        page.wait_for_timeout(200)
        after_orbit = canvas.get_attribute("data-camera-position")
        assert before_position != after_orbit, "Left-drag did not orbit the camera"
        before_pan = canvas.get_attribute("data-camera-target")
        page.mouse.down(button="right")
        page.mouse.move(x + 155, y + 68, steps=12)
        page.mouse.up(button="right")
        page.wait_for_timeout(200)
        assert before_pan != canvas.get_attribute("data-camera-target"), "Right-drag did not pan"
        before_zoom = canvas.get_attribute("data-camera-position")
        page.mouse.wheel(0, -340)
        page.wait_for_timeout(350)
        assert before_zoom != canvas.get_attribute("data-camera-position"), "Wheel zoom did not dolly"
        capture(page, "orbit-pan-zoom", touch)
        page.get_by_role("button", name="Reset camera view").click()
        page.wait_for_timeout(1000)

    expect(page.get_by_role("region", name="Explorer introduction")).to_have_count(0)
    expect(nav.get_by_role("button", name="Expand object list")).to_have_attribute("aria-expanded", "false")
    nav.get_by_role("button", name="Expand object list").click()
    expect(nav).to_contain_text("2 objects")
    earth_item = nav.locator(".atlas-object-item").filter(has_text="Earth")
    expect(earth_item).to_be_visible()
    expect(earth_item).to_be_in_viewport()
    capture(page, "encounter-enhanced", touch)
    nav.locator("summary").filter(has_text="Display & scientific options").click()
    expect(nav.get_by_label("Celestial lighting mode")).to_have_value("inspection")
    assert nav.bounding_box()["width"] <= 181
    size_picker = nav.get_by_label("Celestial body size mode")
    expect(size_picker).to_have_value("enhanced")
    size_picker.select_option("physical")
    expect(size_picker).to_have_value("physical")
    capture(page, "encounter-physical", touch)
    size_picker.select_option("enhanced")
    expect(nav.get_by_role("button", name="Moon Horizons arc")).to_have_attribute("aria-pressed", "true")
    expect(nav.get_by_role("button", name="LD reference guides")).to_have_attribute("aria-pressed", "true")
    expect(nav).not_to_contain_text("No verified Moon position")
    moon_item = nav.locator(".atlas-object-item").filter(has_text="Moon")
    expect(moon_item).to_be_visible()
    phase[0] = "Moon selection, focus and inspector"
    moon_item.click()
    expect(moon_item).to_have_attribute("aria-pressed", "true")
    page.get_by_role("complementary", name="Selected asteroid details").get_by_role(
        "button", name="Expand inspector"
    ).click()
    inspector = page.get_by_role("complementary", name="Selected asteroid details")
    expect(inspector.get_by_text("EARTH–MOON SEPARATION")).to_be_visible()
    expect(inspector).to_contain_text("384,400")
    nav.get_by_role("button", name="Focus").click()
    lighting = page.get_by_label("Celestial lighting mode")
    expect(lighting).to_have_value("inspection")
    lighting.select_option("physical")
    expect(lighting).to_have_value("physical")
    lighting.select_option("inspection")
    expect(lighting).to_have_value("inspection")
    page.wait_for_timeout(1250)  # let the camera transition finish before visual evidence
    capture(page, "moon-focus", touch)
    phase[0] = "Earth focus and lighting"
    earth_item.click()
    expect(earth_item).to_have_attribute("aria-pressed", "true")
    inspector = page.get_by_role("complementary", name="Selected asteroid details")
    expect(inspector.get_by_text("EARTH GEOCENTER")).to_be_visible()
    nav.get_by_role("button", name="Focus").click()
    earth_lighting = page.get_by_label("Celestial lighting mode")
    expect(earth_lighting).to_have_value("inspection")
    page.wait_for_timeout(1200)
    expect(page.get_by_label("Visualization reference")).to_contain_text("COMBINED MOON")
    expect(page.get_by_label("Visualization reference")).to_contain_text("LUNAR MOTION ×1")
    assert inspector.bounding_box()["width"] <= 181
    capture(page, "earth-focus", touch)
    earth_lighting.select_option("physical")
    expect(earth_lighting).to_have_value("physical")
    capture(page, "earth-physical-sunlight", touch)
    earth_lighting.select_option("inspection")
    expect(page.get_by_text("No common verified epoch")).to_have_count(0)
    phase[0] = "object selection"
    second = nav.get_by_role("button", name="SYNTHETIC TEST 900002")
    second.click()
    expect(second).to_have_attribute("aria-pressed", "true")
    expect(page.get_by_role("button", name="Encounter detail")).to_have_attribute(
        "aria-pressed", "true"
    )
    phase[0] = "orbital context toggle"
    page.get_by_role("button", name="Orbital context").click()
    expect(nav.get_by_role("button", name="Earth-centered lunar guide")).to_have_attribute("aria-pressed", "true")
    expect(page.get_by_label("Visualization reference")).to_contain_text("MOON RELATIVE ARC ×35")
    capture(page, "orbital-context", touch)
    expect(page.get_by_role("button", name="Orbital context")).to_have_attribute(
        "aria-pressed", "true"
    )
    phase[0] = "encounter detail toggle"
    page.get_by_role("button", name="Encounter detail").click()
    expect(page.get_by_role("button", name="Encounter detail")).to_have_attribute(
        "aria-pressed", "true"
    )
    # Timeline folding is independent of the selected epoch and other panels.
    expect(page.get_by_role("button", name="Expand timeline")).to_be_visible()
    page.get_by_role("button", name="Expand timeline").click()
    page.get_by_role("button", name="Collapse timeline").click()
    expect(page.get_by_label("Shared TDB epoch")).to_have_count(0)
    expect(page.get_by_role("button", name="Expand timeline")).to_have_attribute("aria-expanded", "false")
    capture(page, "timeline-collapsed", touch)
    page.get_by_role("button", name="Expand timeline").click()
    epoch = page.get_by_label("Shared TDB epoch")
    epoch.fill("5")
    expect(epoch).to_have_value("5")
    phase[0] = "isolate focus reset"
    isolate = nav.get_by_role("button", name="Isolate")
    isolate.click()
    expect(nav.get_by_role("button", name="Show all")).to_have_attribute("aria-pressed", "true")
    nav.get_by_role("button", name="Focus").click()
    nav.get_by_role("button", name="Return to overview").click()
    expect(nav.get_by_label("Celestial lighting mode")).to_have_value("inspection")
    expect(nav.get_by_role("button", name="Isolate")).to_have_attribute("aria-pressed", "false")
    phase[0] = "switching to single-object inspector"
    page.get_by_role("button", name="Single-object inspector").click()
    expect(page.get_by_role("button", name="Multi-object overview")).to_be_visible(timeout=10000)
    page.wait_for_timeout(450)
    capture(page, "single-object-inspector", touch)
    phase[0] = "switching back to overview"
    page.get_by_role("button", name="Multi-object overview").click()
    expect(page.get_by_role("region", name="Explorer introduction")).to_be_visible(timeout=10000)
    page.get_by_role("button", name="Encounter detail").click()
    expect(page.get_by_role("region", name="Asteroid selection")).to_be_visible()
    assert not errors, errors
    page.close()

with sync_playwright() as pw:
    browser = pw.chromium.launch(args=["--enable-unsafe-swiftshader"])
    run(browser, False)
    run(browser, True)

    fallback = browser.new_page(viewport={"width": 900, "height": 650})
    errors = []
    fallback.on("pageerror", lambda error: errors.append(str(error)))
    fallback.route("**/textures/*.jpg", lambda route: route.abort())
    fallback.goto(URL)
    expect(fallback.get_by_role("button", name="Explore Earth encounters")).to_be_visible(timeout=20000)
    fallback.get_by_role("button", name="Explore Earth encounters").click()
    expect(fallback.get_by_role("region", name="Asteroid selection")).to_be_visible()
    assert not errors, errors
    fallback.close()
    browser.close()

