import pytest

from tests.support.classic.asserts import assert_success
from tests.support.image import png_dimensions

from . import element_dimensions, take_element_screenshot

# CSS zoom on the embedding element scales the device pixel ratio of the frame's document, so the
# screenshot of an element in the frame has to be taken at that ratio.

QUADRANTS = """
    <div id="quadrants" style="display: grid; width: 200px; grid-template: 100px 100px / 100px 100px">
      <div style="background: red"></div>
      <div style="background: lime"></div>
      <div style="background: blue"></div>
      <div style="background: yellow"></div>
    </div>
"""

NO_MARGIN_STYLE = "<style>body { margin: 0; }</style>"

OUTER_IFRAME_STYLE = """
    <style>
      body {
        margin: 0;
      }
      iframe {
        display: block;
        margin: 0;
        border: 0;
        width: 200px;
        height: 200px;
      }
    </style>
"""


@pytest.mark.parametrize("domain", ["", "alt"], ids=["same_origin", "cross_origin"])
def test_frame_element_in_zoomed_element(session, inline, iframe, domain):
    session.url = inline(
        f"{NO_MARGIN_STYLE}<div style='zoom: 2'>{QUADRANTS}</div>")

    reference_element = session.find.css("#quadrants", all=False)
    reference_dimensions = element_dimensions(session, reference_element)
    device_pixel_ratio = session.execute_script("return window.devicePixelRatio")
    assert reference_dimensions == (
        int(400 * device_pixel_ratio), int(400 * device_pixel_ratio))

    response = take_element_screenshot(session, reference_element.id)
    reference_screenshot = assert_success(response)
    assert png_dimensions(reference_screenshot) == reference_dimensions

    session.url = inline(
        f"{OUTER_IFRAME_STYLE}<div style='zoom: 2'>"
        f"{iframe(NO_MARGIN_STYLE + QUADRANTS, domain=domain)}</div>")

    frame = session.find.css("iframe", all=False)
    session.switch_to_frame(frame)
    element = session.find.css("#quadrants", all=False)
    assert element_dimensions(session, element) == reference_dimensions

    response = take_element_screenshot(session, element.id)
    screenshot = assert_success(response)

    assert png_dimensions(screenshot) == reference_dimensions
    assert screenshot == reference_screenshot
