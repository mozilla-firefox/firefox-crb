import pytest

URL = "https://www.impresainungiorno.gov.it/en/login?parametro=/"
PORTAL_HOST = "iasu.infocamere.it"


async def reaches_login_portal(client):
    load_count = 0

    def on_navigation_committed(event, data):
        nonlocal load_count
        url = data["url"]
        if PORTAL_HOST in url:
            # Made it to the login portal
            return True
        if url == URL:
            load_count += 1
            if load_count == 2:
                # The page got reloaded
                return False

    result = await client.promise_event_listener(
        ["browsingContext.navigationCommitted"],
        check_fn=on_navigation_committed,
        timeout=20,
    )
    await client.navigate(URL, wait="none")
    return await result


@pytest.mark.asyncio
@pytest.mark.with_interventions
async def test_enabled(client):
    assert await reaches_login_portal(client)


@pytest.mark.asyncio
@pytest.mark.without_interventions
async def test_disabled(client):
    assert not await reaches_login_portal(client)
