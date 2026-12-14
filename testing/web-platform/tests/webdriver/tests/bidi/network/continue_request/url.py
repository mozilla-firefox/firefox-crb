import asyncio

import pytest

from webdriver.bidi.modules.script import ContextTarget

from .. import (
    assert_response_event,
    BEFORE_REQUEST_SENT_EVENT,
    RESPONSE_COMPLETED_EVENT,
    RESPONSE_STARTED_EVENT,
)

pytestmark = pytest.mark.asyncio

CONTEXT_LOAD_EVENT = "browsingContext.load"


async def test_navigation(
    bidi_session,
    subscribe_events,
    setup_blocked_request,
    top_context,
    url,
    inline,
    wait_for_event,
    wait_for_future_safe,
):
    initial_url = inline("<div id='from-initial'>initial</div>")
    redirect_url = inline("<div id='from-redirect'>redirect</div>")

    request = await setup_blocked_request(
        phase="beforeRequestSent",
        navigate=True,
        blocked_url=initial_url,
    )

    # Collect all beforeRequestSent, responseStarted and responseCompleted
    # events for the rest of the test.
    events = []
    async def on_event(method, data):
        events.append([method, data])

    remove_before_request_sent_listener = bidi_session.add_event_listener(
        BEFORE_REQUEST_SENT_EVENT, on_event
    )
    remove_response_completed_listener = bidi_session.add_event_listener(
        RESPONSE_COMPLETED_EVENT, on_event
    )
    remove_response_started_listener = bidi_session.add_event_listener(
        RESPONSE_STARTED_EVENT, on_event
    )

    # Note: only subscribe to network events after setup_blocked_request is done
    # otherwise the event subscription required to setup the blocked request
    # will collide with the global subscription here.
    await subscribe_events(
        events=[
            CONTEXT_LOAD_EVENT,
            BEFORE_REQUEST_SENT_EVENT,
            RESPONSE_COMPLETED_EVENT,
            RESPONSE_STARTED_EVENT,
        ]
    )

    on_load = wait_for_event(CONTEXT_LOAD_EVENT)
    await bidi_session.network.continue_request(request=request, url=redirect_url)
    event = await wait_for_future_safe(on_load)

    # Check the node from the initial url is not available in the page.
    nodes = await bidi_session.browsing_context.locate_nodes(
        context=top_context["context"],
        locator={"type": "css", "value": "#from-initial"},
    )
    assert len(nodes) == 0

    # Check the node from the redirected url is available in the page.
    nodes = await bidi_session.browsing_context.locate_nodes(
        context=top_context["context"],
        locator={"type": "css", "value": "#from-redirect"},
    )
    assert len(nodes) == 1

    # Check that the window.location remains on initial_url
    result = await bidi_session.script.evaluate(
        expression="window.location.href",
        target=ContextTarget(top_context["context"]),
        await_promise=False,
    )

    assert result["value"] == initial_url

    # Check that only the expected number of events were received.
    assert len(events) == 2

    expected_request = {"method": "GET", "url": redirect_url}
    expected_response = {"url": redirect_url}

    assert events[0][0] == "network.responseStarted"
    assert_response_event(
        events[0][1],
        expected_event={
            "request": expected_request,
            "response": expected_response,
            "redirectCount": 0,
        },
    )

    assert events[1][0] == "network.responseCompleted"
    assert_response_event(
        events[1][1],
        expected_event={
            "request": expected_request,
            "response": expected_response,
            "redirectCount": 0,
        },
    )

    remove_before_request_sent_listener()
    remove_response_completed_listener()
    remove_response_started_listener()


SUBRESOURCE_SCRIPTS = {
    "fetch": """
        async ({url}) => {
            const response = await fetch(url);
            return await response.text();
        }
    """,
    "xhr": """
        ({url}) => new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", url);
            xhr.onload = () => resolve(xhr.responseText);
            xhr.onerror = () => reject(new Error("XHR failed"));
            xhr.send();
        })
    """,
    "script": """
        ({url}) => new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = url;
            script.onload = () => resolve("loaded");
            script.onerror = () => reject(new Error("script failed"));
            document.head.appendChild(script);
        })
    """,
}


@pytest.mark.parametrize(
    "resource_type, blocked_path, redirect_path, expected",
    [
        (
            "fetch",
            "/webdriver/tests/bidi/network/support/empty.txt",
            "/webdriver/tests/bidi/network/support/other.txt",
            "other\n",
        ),
        (
            "xhr",
            "/webdriver/tests/bidi/network/support/empty.txt",
            "/webdriver/tests/bidi/network/support/other.txt",
            "other\n",
        ),
        (
            "script",
            "/webdriver/tests/bidi/network/support/empty.js",
            "/webdriver/tests/bidi/network/support/empty.js?redirected",
            "loaded",
        ),
    ],
)
async def test_subresource(
    bidi_session,
    top_context,
    url,
    setup_network_test,
    add_intercept,
    wait_for_event,
    wait_for_future_safe,
    resource_type,
    blocked_path,
    redirect_path,
    expected,
):
    blocked_url = url(blocked_path)
    redirect_url = url(redirect_path)

    await setup_network_test(
        events=[BEFORE_REQUEST_SENT_EVENT], contexts=[top_context["context"]]
    )

    await add_intercept(
        phases=["beforeRequestSent"],
        url_patterns=[{"type": "string", "pattern": blocked_url}],
    )

    on_before_request_sent = wait_for_event(BEFORE_REQUEST_SENT_EVENT)
    load = asyncio.ensure_future(
        bidi_session.script.call_function(
            function_declaration=SUBRESOURCE_SCRIPTS[resource_type],
            arguments=[
                {
                    "type": "object",
                    "value": [["url", {"type": "string", "value": blocked_url}]],
                }
            ],
            await_promise=True,
            target=ContextTarget(top_context["context"]),
        )
    )
    event = await wait_for_future_safe(on_before_request_sent)
    assert event["isBlocked"] is True

    await bidi_session.network.continue_request(
        request=event["request"]["request"], url=redirect_url
    )

    result = await asyncio.wait_for(load, timeout=10)
    assert result["value"] == expected
