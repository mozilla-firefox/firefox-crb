import pytest
from webdriver.error import NoSuchElementException

URL = "https://www.ipot.ai/studio/?login"
CARD_CSS = ".card-qr"
QR_CSS = ".code-qr svg path"


async def does_qr_code_load(client):
    await client.navigate(URL)
    client.await_css(CARD_CSS, is_displayed=True, timeout=30)
    try:
        client.await_css(QR_CSS, timeout=20)
        return True
    except NoSuchElementException:
        return False


@pytest.mark.asyncio
@pytest.mark.with_interventions
async def test_enabled(client):
    assert await does_qr_code_load(client)


@pytest.mark.asyncio
@pytest.mark.without_interventions
async def test_disabled(client):
    assert not await does_qr_code_load(client)
