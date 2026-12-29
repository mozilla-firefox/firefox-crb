# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

from fluent.migrate.helpers import transforms_from


def migrate(ctx):
    """Bug 2103676 - Add the About overlay to the Custom Widgets sidebar, part {index}."""

    source = "browser/browser/newtab/newtab.ftl"

    sidebar = "browser/browser/sidebar.ftl"
    ctx.add_transforms(
        sidebar,
        sidebar,
        transforms_from(
            """
custom-widgets-about-title = {COPY_PATTERN(from_path, "newtab-widget-about-title")}
custom-widgets-about-description-label = {COPY_PATTERN(from_path, "newtab-widget-about-description-label")}
custom-widgets-about-created-label = {COPY_PATTERN(from_path, "newtab-widget-about-created-label")}
custom-widgets-about-created-date = {COPY_PATTERN(from_path, "newtab-widget-about-created-date")}
custom-widgets-about-updated-label = {COPY_PATTERN(from_path, "newtab-widget-about-updated-label")}
custom-widgets-about-updated-date = {COPY_PATTERN(from_path, "newtab-widget-about-updated-date")}
custom-widgets-about-ai-note = {COPY_PATTERN(from_path, "newtab-widget-about-ai-note")}
custom-widgets-about-close-button = {COPY_PATTERN(from_path, "newtab-widget-about-close-button")}
""",
            from_path=source,
        ),
    )

    custom_widgets = "browser/browser/customWidgets.ftl"
    ctx.add_transforms(
        custom_widgets,
        custom_widgets,
        transforms_from(
            """
custom-widgets-card-menu-about = {COPY_PATTERN(from_path, "newtab-widget-about-menu-item")}
""",
            from_path=source,
        ),
    )
