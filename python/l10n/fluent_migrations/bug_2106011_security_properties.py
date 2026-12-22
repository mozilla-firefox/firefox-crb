# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

import fluent.syntax.ast as FTL
from fluent.migrate.transforms import COPY


def migrate(ctx):
    """Bug 2106011 - Migrate security.properties to Fluent, part {index}."""

    source = "dom/chrome/security/security.properties"
    target = "dom/dom/security.ftl"
    ctx.add_transforms(
        target,
        target,
        [
            FTL.Message(
                id=FTL.Identifier("security-insecure-password-on-page"),
                value=COPY(source, "InsecurePasswordsPresentOnPage"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-insecure-password-form-action"),
                value=COPY(source, "InsecureFormActionPasswordsPresent"),
            ),
            FTL.Message(
                id=FTL.Identifier("security-insecure-password-on-iframe"),
                value=COPY(source, "InsecurePasswordsPresentOnIframe"),
            ),
        ],
    )
