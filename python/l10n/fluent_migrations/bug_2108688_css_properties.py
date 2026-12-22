# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

import fluent.syntax.ast as FTL
from fluent.migrate.helpers import VARIABLE_REFERENCE
from fluent.migrate.transforms import REPLACE


def migrate(ctx):
    """Bug 2108688 - Migrate css.properties to Fluent, part {index}."""

    source = "dom/chrome/layout/css.properties"
    target = "dom/dom/layout.ftl"
    ctx.add_transforms(
        target,
        target,
        [
            FTL.Message(
                id=FTL.Identifier("css-stylesheet-mime-type-blocked"),
                value=REPLACE(
                    source,
                    "MimeNotCss",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
            FTL.Message(
                id=FTL.Identifier("css-stylesheet-mime-type-loaded"),
                value=REPLACE(
                    source,
                    "MimeNotCssWarn",
                    {
                        "%1$S": VARIABLE_REFERENCE("url"),
                        "%2$S": VARIABLE_REFERENCE("mimeType"),
                    },
                ),
            ),
        ],
    )
