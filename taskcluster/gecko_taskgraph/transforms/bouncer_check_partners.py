# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
"""
Add the partner bouncer products of a release to bouncer check tasks.
"""

from mozilla_taskgraph.worker_types import get_release_config
from taskgraph.transforms.base import TransformSequence

from gecko_taskgraph.transforms.bouncer_submission_partners import (
    get_partner_bouncer_products,
)

transforms = TransformSequence()


@transforms.add
def add_partner_products(config, jobs):
    release_config = get_release_config(config)

    for job in jobs:
        products = {}
        for product in get_partner_bouncer_products(
            config,
            job["shipping-product"],
            job.pop("bouncer-products"),
            release_config["version"],
        ):
            # Sample one valid locale per platform. Japanese has separate macOS builds.
            platforms_by_locale = {}
            for platform, locales in product.locales_by_platform.items():
                locale = "en-US" if "en-US" in locales else locales[0]
                platforms_by_locale.setdefault(locale, []).append(platform)
            for locale, platforms in platforms_by_locale.items():
                products[f"{product.name}/{locale}"] = {
                    "product-name": product.name,
                    "platforms": sorted(platforms),
                    "locales": [locale],
                }

        if not products:
            continue

        job["run"]["config-json"] = {"products": products}
        yield job
