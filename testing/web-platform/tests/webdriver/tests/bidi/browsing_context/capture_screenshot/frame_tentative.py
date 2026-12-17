import pytest

from webdriver.bidi.modules.browsing_context import ElementOptions
from webdriver.bidi.modules.script import ContextTarget

from tests.support.image import png_dimensions
from tests.support.screenshot import (
    DEFAULT_CONTENT,
    INNER_IFRAME_STYLE,
    OUTER_IFRAME_STYLE,
    REFERENCE_CONTENT,
    REFERENCE_STYLE,
)

from . import (
    capture_screenshot_and_assert_visual_viewport_dimensions,
    get_physical_element_dimensions,
)

pytestmark = pytest.mark.asyncio


# The 200px fixture does not create viewport overflow.
async def test_iframe(bidi_session, top_context, inline, iframe):
    iframe_content = f"{INNER_IFRAME_STYLE}{DEFAULT_CONTENT}"
    url = inline(f"{OUTER_IFRAME_STYLE}{iframe(iframe_content)}")
    await bidi_session.browsing_context.navigate(context=top_context["context"],
                                                 url=url,
                                                 wait="complete")
    reference_data = await capture_screenshot_and_assert_visual_viewport_dimensions(
        bidi_session, top_context)

    all_contexts = await bidi_session.browsing_context.get_tree(root=top_context["context"])
    frame_context = all_contexts[0]["children"][0]

    data = await bidi_session.browsing_context.capture_screenshot(context=frame_context["context"])

    assert png_dimensions(data) < png_dimensions(reference_data)


@pytest.mark.parametrize("domain", ["", "alt"], ids=["same_origin", "cross_origin"])
async def test_context_origin(bidi_session, top_context, inline, iframe, compare_png_bidi, domain):
    initial_url = inline(f"{REFERENCE_STYLE}{REFERENCE_CONTENT}")
    await bidi_session.browsing_context.navigate(context=top_context["context"],
                                                 url=initial_url,
                                                 wait="complete")

    reference_data = await capture_screenshot_and_assert_visual_viewport_dimensions(
        bidi_session, top_context)

    iframe_content = f"{INNER_IFRAME_STYLE}{DEFAULT_CONTENT}"
    new_url = inline(f"{OUTER_IFRAME_STYLE}{iframe(iframe_content, domain=domain)}")
    await bidi_session.browsing_context.navigate(context=top_context["context"],
                                                 url=new_url,
                                                 wait="complete")

    data = await capture_screenshot_and_assert_visual_viewport_dimensions(
        bidi_session, top_context)
    comparison = await compare_png_bidi(data, reference_data)

    assert comparison.equal()


@pytest.mark.parametrize("domain", ["", "alt"], ids=["same_origin", "cross_origin"])
async def test_frame_element_zoomed(
    bidi_session, top_context, inline, iframe, compare_png_bidi, domain
):
    # Use solid colors only, because text is rasterized differently when it is
    # scaled by the CSS zoom instead of the device pixel ratio.
    quadrants = """
        <style>body { margin: 0; }</style>
        <div id="quadrants" style="display: grid; width: 200px; grid-template: 100px 100px / 100px 100px">
          <div style="background: red"></div>
          <div style="background: lime"></div>
          <div style="background: blue"></div>
          <div style="background: yellow"></div>
        </div>
    """

    await bidi_session.browsing_context.navigate(
        context=top_context["context"],
        url=inline(f"<div style='zoom: 2'>{quadrants}</div>"),
        wait="complete",
    )
    element = await bidi_session.script.evaluate(
        await_promise=False,
        expression="document.querySelector('#quadrants')",
        target=ContextTarget(top_context["context"]),
    )
    reference_dimensions = await get_physical_element_dimensions(
        bidi_session, top_context, element
    )
    reference_data = await bidi_session.browsing_context.capture_screenshot(
        context=top_context["context"], clip=ElementOptions(element=element)
    )
    assert png_dimensions(reference_data) == reference_dimensions

    await bidi_session.browsing_context.navigate(
        context=top_context["context"],
        url=inline(
            f"{OUTER_IFRAME_STYLE}<div style='zoom: 2'>"
            f"{iframe(quadrants, domain=domain)}</div>"
        ),
        wait="complete",
    )
    all_contexts = await bidi_session.browsing_context.get_tree(
        root=top_context["context"]
    )
    frame_context = all_contexts[0]["children"][0]

    element = await bidi_session.script.evaluate(
        await_promise=False,
        expression="document.querySelector('#quadrants')",
        target=ContextTarget(frame_context["context"]),
    )
    assert (
        await get_physical_element_dimensions(bidi_session, frame_context, element)
        == reference_dimensions
    )

    data = await bidi_session.browsing_context.capture_screenshot(
        context=frame_context["context"], clip=ElementOptions(element=element)
    )

    assert png_dimensions(data) == reference_dimensions
    comparison = await compare_png_bidi(data, reference_data)
    assert comparison.equal()
