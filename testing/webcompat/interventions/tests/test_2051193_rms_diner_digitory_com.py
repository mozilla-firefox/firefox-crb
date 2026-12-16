import pytest

URL = "https://rms-diner.digitory.com/?store=82"
LOADING_TEXT = "Getting restaurant information"


async def is_stuck_loading(client):
    await client.navigate(URL, wait="load")
    await client.stall(6)
    return client.execute_script(
        "return location.hash.startsWith('#/setup')"
    ) and client.find_text(LOADING_TEXT, is_displayed=True)


@pytest.mark.asyncio
@pytest.mark.with_interventions
async def test_enabled(client):
    assert not await is_stuck_loading(client)


@pytest.mark.asyncio
@pytest.mark.without_interventions
async def test_disabled(client):
    assert await is_stuck_loading(client)
