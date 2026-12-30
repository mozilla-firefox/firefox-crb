# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

from fluent.migrate.helpers import transforms_from


def migrate(ctx):
    """Bug 2111715 - Remove "nova" from about:privatebrowsing string IDs, part {index}."""

    path = "browser/browser/aboutPrivateBrowsing.ftl"
    ctx.add_transforms(
        path,
        path,
        transforms_from(
            """
about-private-browsing-info-header = {COPY_PATTERN(from_path, "about-private-browsing-nova-info-header")}
about-private-browsing-info-subheader2 = {COPY_PATTERN(from_path, "about-private-browsing-nova-info-subheader2")}
about-private-browsing-info-body = {COPY_PATTERN(from_path, "about-private-browsing-nova-info-body")}
about-private-browsing-info-link = {COPY_PATTERN(from_path, "about-private-browsing-nova-info-link")}
""",
            from_path=path,
        ),
    )
