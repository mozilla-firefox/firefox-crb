# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

from fluent.migrate.helpers import transforms_from


def migrate(ctx):
    """Bug 2087290 - Rename the enterprise forced restart button string, part {index}."""

    path = "toolkit/toolkit/enterprise/enterprise.ftl"
    ctx.add_transforms(
        path,
        path,
        transforms_from(
            """
restart-forced-button-label = {COPY_PATTERN(from_path, "restart-button-label")}
""",
            from_path=path,
        ),
    )
