# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

from fluent.migrate.helpers import transforms_from


def migrate(ctx):
    """Bug 2105664 - Split IP Protection panel message strings for menu messages, part {index}."""

    path = "browser/browser/ipProtection.ftl"
    ctx.add_transforms(
        path,
        path,
        transforms_from(
            """
ipprotection-message-default-browser-confirmation-heading = {COPY_PATTERN(from_path, "ipprotection-message-default-browser-confirmation.heading")}
ipprotection-message-default-browser-confirmation-message = {COPY_PATTERN(from_path, "ipprotection-message-default-browser-confirmation.message")}
ip-protection-site-inclusion-promo-message = {COPY_PATTERN(from_path, "site-rules-inclusion-prompt.message")}
""",
            from_path=path,
        ),
    )
