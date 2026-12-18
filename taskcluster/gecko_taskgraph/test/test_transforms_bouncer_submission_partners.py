# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import pytest
from mozunit import main

from gecko_taskgraph.test.conftest import FakeTransformConfig
from gecko_taskgraph.transforms import bouncer_aliases, bouncer_check_partners
from gecko_taskgraph.transforms import bouncer_submission_partners as submission

MAC = "macosx64-shippable"
WIN = "win32-shippable"
WIN64 = "win64-shippable"
PRODUCT = "Firefox-160.0-acme-one"
STUB = PRODUCT + "-stub"


def make_config(entry, *, attribution=False):
    entry = {"locales": ["en-US"], "publish_to_releases": True, **entry}
    if attribution:
        partners = {
            "release-partner-attribution": {
                "configs": [dict(entry, campaign="acme", content="one")]
            }
        }
    else:
        partners = {"release-partner-repack": {"acme": {"one": entry}}}
    return FakeTransformConfig(
        params={
            "version": "160.0",
            "app_version": "160.0",
            "next_version": "160.0.1",
            "build_number": 1,
            "release_partner_config": partners,
            "release_partners": [],
        },
    )


@pytest.mark.parametrize(
    "entry, expected",
    [
        pytest.param(
            {"platforms": [MAC, WIN, WIN64]},
            {PRODUCT: {"osx", "win", "win64"}},
            id="full-installers-by-default",
        ),
        pytest.param(
            {"platforms": [WIN], "repack_stub_installer": "false"},
            {PRODUCT: {"win"}},
            id="stub-disabled",
        ),
        pytest.param(
            {"platforms": [WIN64], "repack_stub_installer": True},
            {PRODUCT: {"win64"}},
            id="win64-without-win32-stub",
        ),
        pytest.param(
            {"platforms": [MAC, WIN, WIN64], "repack_stub_installer": "true"},
            {PRODUCT: {"osx", "win", "win64"}, STUB: {"win", "win64"}},
            id="windows-platforms-share-win32-stub",
        ),
        pytest.param(
            {"platforms": [MAC, WIN], "locales": ["ja"]},
            {PRODUCT: {"win"}},
            id="ja-excludes-macos",
        ),
        pytest.param({"platforms": [WIN], "locales": []}, {}, id="no-locales"),
        pytest.param(
            {"platforms": [WIN], "publish_to_releases": "false"},
            {},
            id="unpublished-repack",
        ),
    ],
)
def test_repack_products_and_aliases(entry, expected):
    config = make_config(entry)
    assert_products_and_aliases(config, expected)


@pytest.mark.parametrize(
    "platforms, expected",
    [
        pytest.param(
            [MAC, WIN, WIN64],
            {PRODUCT: {"osx"}, STUB: {"win", "win64"}},
            id="macos-dmg-and-windows-stub",
        ),
        pytest.param([WIN], {STUB: {"win"}}, id="win32-stub-only"),
        pytest.param([WIN64], {}, id="win64-without-win32-stub"),
    ],
)
def test_attribution_products_and_aliases(platforms, expected):
    config = make_config({"platforms": platforms}, attribution=True)
    assert_products_and_aliases(config, expected)


def assert_products_and_aliases(config, expected):
    job = {
        "shipping-product": "firefox",
        "bouncer-products": ["installer", "stub-installer"],
        "partner-bouncer-products-per-alias": {
            "PARTNER-latest": "installer",
            "PARTNER-stub": "stub-installer",
        },
    }

    entries = submission.craft_bouncer_entries(config, job)
    aliases = bouncer_aliases.craft_bouncer_entries(config, job)

    assert {
        name: set(entry["paths_per_bouncer_platform"])
        for name, entry in entries.items()
    } == expected
    assert set(aliases.values()) == set(entries)
    if STUB in entries:
        assert aliases["acme-one-stub"] == STUB
        for path in entries[STUB]["paths_per_bouncer_platform"].values():
            assert "/win32/" in path


@pytest.mark.parametrize(
    "locales, expected",
    [
        pytest.param(
            ["de", "en-US"], {"win": "en-US", "osx": "en-US"}, id="prefer-en-US"
        ),
        pytest.param(
            ["ja", "ja-JP-mac"],
            {"win": "ja", "osx": "ja-JP-mac"},
            id="platform-specific-japanese",
        ),
        pytest.param(["ja-JP-mac"], {"osx": "ja-JP-mac"}, id="mac-only"),
        pytest.param([], {}, id="no-locales"),
    ],
)
def test_partner_bouncer_check_samples_supported_locales(locales, expected):
    config = make_config({"platforms": [WIN, MAC], "locales": locales})
    job = {
        "shipping-product": "firefox",
        "bouncer-products": ["installer", "stub-installer"],
        "run": {},
    }
    jobs = list(bouncer_check_partners.add_partner_products(config, [job]))
    if not expected:
        assert not jobs
        return

    (check,) = jobs
    products = check["run"]["config-json"]["products"]
    samples = [
        (platform, locale)
        for product in products.values()
        for platform in product["platforms"]
        for locale in product["locales"]
    ]
    assert sorted(samples) == sorted(expected.items())


if __name__ == "__main__":
    main()
