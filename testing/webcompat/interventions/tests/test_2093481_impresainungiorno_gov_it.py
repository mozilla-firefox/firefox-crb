import pytest

URL = "https://www.impresainungiorno.gov.it/login?parametro=/"
PORTAL_HOST = "iasu.infocamere.it"


async def reaches_login_portal(client):
    await client.navigate(URL, wait="none")
    for _ in range(20):
        await client.stall(1)
        if PORTAL_HOST in client.current_url:
            return True
    return False


@pytest.mark.asyncio
@pytest.mark.with_interventions
async def test_enabled(client):
    assert await reaches_login_portal(client)


@pytest.mark.asyncio
@pytest.mark.without_interventions
async def test_disabled(client):
    assert not await reaches_login_portal(client)
