import pytest

URL = "https://www.inegi.org.mx/app/mapa/denue/default.aspx"
MAP_CSS = "#map2D canvas"


@pytest.mark.asyncio
@pytest.mark.with_interventions
async def test_enabled(client):
    await client.navigate(URL)
    assert client.await_css(MAP_CSS, is_displayed=True, timeout=20)


@pytest.mark.asyncio
@pytest.mark.without_interventions
async def test_disabled(client):
    await client.navigate(URL)
    await client.stall(5)
    assert not client.find_css(MAP_CSS)
