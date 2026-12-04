# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

from fluent.migrate.helpers import transforms_from


def migrate(ctx):
    """Bug 2093264 - Move the translate selection context menu strings to toolkit, part {index}."""

    source = "browser/browser/translations.ftl"
    target = "toolkit/toolkit/translations/translationsPanels.ftl"
    ctx.add_transforms(
        target,
        target,
        transforms_from(
            """
main-context-menu-translate-selection =
    .label = {COPY_PATTERN(from_path, "main-context-menu-translate-selection.label")}
    .accesskey = {COPY_PATTERN(from_path, "main-context-menu-translate-selection.accesskey")}
main-context-menu-translate-selection-to-language =
    .label = {COPY_PATTERN(from_path, "main-context-menu-translate-selection-to-language.label")}
    .accesskey = {COPY_PATTERN(from_path, "main-context-menu-translate-selection-to-language.accesskey")}
main-context-menu-translate-link-text =
    .label = {COPY_PATTERN(from_path, "main-context-menu-translate-link-text.label")}
    .accesskey = {COPY_PATTERN(from_path, "main-context-menu-translate-link-text.accesskey")}
main-context-menu-translate-link-text-to-language =
    .label = {COPY_PATTERN(from_path, "main-context-menu-translate-link-text-to-language.label")}
    .accesskey = {COPY_PATTERN(from_path, "main-context-menu-translate-link-text-to-language.accesskey")}
""",
            from_path=source,
        ),
    )
