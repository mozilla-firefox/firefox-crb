# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

from fluent.migrate.helpers import transforms_from


def migrate(ctx):
    """Bug 2093264 - Move the translations panel strings to toolkit, part {index}."""

    source = "browser/browser/translations.ftl"
    target = "toolkit/toolkit/translations/translationsPanels.ftl"
    ctx.add_transforms(
        target,
        target,
        transforms_from(
            """
translations-panel-settings-button =
    .aria-label = {COPY_PATTERN(from_path, "translations-panel-settings-button.aria-label")}
translations-panel-choose-language =
    .label = {COPY_PATTERN(from_path, "translations-panel-choose-language.label")}
select-translations-panel-header = {COPY_PATTERN(from_path, "select-translations-panel-header")}
select-translations-panel-from-label = {COPY_PATTERN(from_path, "select-translations-panel-from-label")}
select-translations-panel-to-label = {COPY_PATTERN(from_path, "select-translations-panel-to-label")}
select-translations-panel-try-another-language-label = {COPY_PATTERN(from_path, "select-translations-panel-try-another-language-label")}
select-translations-panel-cancel-button =
    .label = {COPY_PATTERN(from_path, "select-translations-panel-cancel-button.label")}
select-translations-panel-copy-button =
    .label = {COPY_PATTERN(from_path, "select-translations-panel-copy-button.label")}
select-translations-panel-copy-button-copied =
    .label = {COPY_PATTERN(from_path, "select-translations-panel-copy-button-copied.label")}
select-translations-panel-done-button =
    .label = {COPY_PATTERN(from_path, "select-translations-panel-done-button.label")}
select-translations-panel-translate-full-page-button =
    .label = {COPY_PATTERN(from_path, "select-translations-panel-translate-full-page-button.label")}
select-translations-panel-translate-button =
    .label = {COPY_PATTERN(from_path, "select-translations-panel-translate-button.label")}
select-translations-panel-try-again-button =
    .label = {COPY_PATTERN(from_path, "select-translations-panel-try-again-button.label")}
select-translations-panel-idle-placeholder-text = {COPY_PATTERN(from_path, "select-translations-panel-idle-placeholder-text")}
select-translations-panel-translating-placeholder-text = {COPY_PATTERN(from_path, "select-translations-panel-translating-placeholder-text")}
select-translations-panel-init-failure-message =
    .message = {COPY_PATTERN(from_path, "select-translations-panel-init-failure-message.message")}
select-translations-panel-translation-failure-message =
    .message = {COPY_PATTERN(from_path, "select-translations-panel-translation-failure-message.message")}
select-translations-panel-unsupported-language-message-known =
    .message = {COPY_PATTERN(from_path, "select-translations-panel-unsupported-language-message-known-2.message")}
select-translations-panel-unsupported-language-message-unknown =
    .message = {COPY_PATTERN(from_path, "select-translations-panel-unsupported-language-message-unknown-2.message")}
select-translations-panel-translation-complete-announcement = {COPY_PATTERN(from_path, "select-translations-panel-translation-complete-announcement")}
""",
            from_path=source,
        ),
    )
