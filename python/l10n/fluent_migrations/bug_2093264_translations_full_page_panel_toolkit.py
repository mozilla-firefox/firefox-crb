# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

from fluent.migrate.helpers import transforms_from


def migrate(ctx):
    """Bug 2093264 - Move the full-page translations panel strings to toolkit, part {index}."""

    source = "browser/browser/translations.ftl"
    target = "toolkit/toolkit/translations/translationsPanels.ftl"
    ctx.add_transforms(
        target,
        target,
        transforms_from(
            """
select-translations-panel-open-translations-settings-menuitem =
    .label = {COPY_PATTERN(from_path, "select-translations-panel-open-translations-settings-menuitem.label")}
translations-panel-settings-manage-languages =
    .label = {COPY_PATTERN(from_path, "translations-panel-settings-manage-languages.label")}
translations-panel-settings-about =
    .label = {COPY_PATTERN(from_path, "translations-panel-settings-about2.label")}
translations-panel-settings-always-translate-language =
    .label = {COPY_PATTERN(from_path, "translations-panel-settings-always-translate-language.label")}
translations-panel-settings-always-translate-unknown-language =
    .label = {COPY_PATTERN(from_path, "translations-panel-settings-always-translate-unknown-language.label")}
translations-panel-settings-always-offer-translation =
    .label = {COPY_PATTERN(from_path, "translations-panel-settings-always-offer-translation.label")}
translations-panel-settings-never-translate-language =
    .label = {COPY_PATTERN(from_path, "translations-panel-settings-never-translate-language.label")}
translations-panel-settings-never-translate-unknown-language =
    .label = {COPY_PATTERN(from_path, "translations-panel-settings-never-translate-unknown-language.label")}
translations-panel-settings-never-translate-site =
    .label = {COPY_PATTERN(from_path, "translations-panel-settings-never-translate-site.label")}
translations-panel-header = {COPY_PATTERN(from_path, "translations-panel-header")}
translations-panel-translate-button =
    .label = {COPY_PATTERN(from_path, "translations-panel-translate-button.label")}
translations-panel-companion-button =
    .aria-label = {COPY_PATTERN(from_path, "translations-panel-companion-button.aria-label")}
    .tooltiptext = {COPY_PATTERN(from_path, "translations-panel-companion-button.tooltiptext")}
translations-panel-translate-button-loading =
    .label = {COPY_PATTERN(from_path, "translations-panel-translate-button-loading.label")}
translations-panel-translate-cancel =
    .label = {COPY_PATTERN(from_path, "translations-panel-translate-cancel.label")}
translations-panel-learn-more-link = {COPY_PATTERN(from_path, "translations-panel-learn-more-link")}
translations-panel-intro-header = {COPY_PATTERN(from_path, "translations-panel-intro-header")}
translations-panel-intro-description = {COPY_PATTERN(from_path, "translations-panel-intro-description")}
translations-panel-error-translating = {COPY_PATTERN(from_path, "translations-panel-error-translating")}
translations-panel-error-load-languages = {COPY_PATTERN(from_path, "translations-panel-error-load-languages")}
translations-panel-error-load-languages-hint = {COPY_PATTERN(from_path, "translations-panel-error-load-languages-hint")}
translations-panel-error-load-languages-hint-button =
    .label = {COPY_PATTERN(from_path, "translations-panel-error-load-languages-hint-button.label")}
translations-panel-error-unsupported = {COPY_PATTERN(from_path, "translations-panel-error-unsupported")}
translations-panel-error-dismiss-button =
    .label = {COPY_PATTERN(from_path, "translations-panel-error-dismiss-button.label")}
translations-panel-error-change-button =
    .label = {COPY_PATTERN(from_path, "translations-panel-error-change-button.label")}
translations-panel-error-unsupported-hint-known = {COPY_PATTERN(from_path, "translations-panel-error-unsupported-hint-known-2")}
translations-panel-error-unsupported-hint-unknown = {COPY_PATTERN(from_path, "translations-panel-error-unsupported-hint-unknown-2")}
translations-panel-from-label = {COPY_PATTERN(from_path, "translations-panel-from-label")}
translations-panel-to-label = {COPY_PATTERN(from_path, "translations-panel-to-label")}
translations-panel-revisit-to-label = {COPY_PATTERN(from_path, "translations-panel-revisit-to-label")}
translations-panel-revisit-header = {COPY_PATTERN(from_path, "translations-panel-revisit-header")}
translations-panel-restore-button =
    .label = {COPY_PATTERN(from_path, "translations-panel-restore-button.label")}
""",
            from_path=source,
        ),
    )
