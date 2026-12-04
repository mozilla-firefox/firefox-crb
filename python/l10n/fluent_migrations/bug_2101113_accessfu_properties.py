# Any copyright is dedicated to the Public Domain.
# http://creativecommons.org/publicdomain/zero/1.0/

import fluent.syntax.ast as FTL
from fluent.migrate.helpers import VARIABLE_REFERENCE
from fluent.migrate.transforms import COPY, REPLACE


def migrate(ctx):
    """Bug 2101113 - Migrate AccessFu.properties to Fluent, part {index}."""

    source = "dom/chrome/accessibility/AccessFu.properties"
    target = "dom/dom/accessible.ftl"

    def message(l10n_id, value):
        return FTL.Message(id=FTL.Identifier(l10n_id), value=value)

    roles = [
        "menubar",
        "scrollbar",
        "alert",
        "menupopup",
        "document",
        "pane",
        "dialog",
        "separator",
        "toolbar",
        "statusbar",
        "columnheader",
        "rowheader",
        "link",
        "outline",
        "outlineitem",
        "pagetab",
        "propertypage",
        "combobox",
        "spinbutton",
        "diagram",
        "animation",
        "buttonmenu",
        "whitespace",
        "pagetablist",
        "canvas",
        "checkmenuitem",
        "radiomenuitem",
        "textcontainer",
        "togglebutton",
        "treetable",
        "caption",
        "heading",
        "comboboxlist",
        "comboboxoption",
        "imagemap",
        "listboxoption",
        "listbox",
        "flatequation",
        "note",
        "figure",
        "definitionlist",
        "term",
        "definition",
        "summary",
        "mathmltable",
        "mathmlcell",
        "mathmlenclosed",
        "mathmlfraction",
        "mathmlroot",
        "mathmlsquareroot",
        "subscript",
        "superscript",
        "banner",
        "complementary",
        "contentinfo",
        "main",
        "navigation",
        "search",
        "region",
    ]

    ctx.add_transforms(
        target,
        target,
        [message(f"a11y-android-role-{key}", COPY(source, key)) for key in roles]
        + [
            message(
                "a11y-android-heading-level",
                REPLACE(
                    source,
                    "headingLevel",
                    {"%1$S": VARIABLE_REFERENCE("level")},
                ),
            ),
            message("a11y-android-state-required", COPY(source, "stateRequired")),
            message(
                "a11y-android-state-partially-checked",
                COPY(source, "statePartiallyChecked"),
            ),
        ],
    )
