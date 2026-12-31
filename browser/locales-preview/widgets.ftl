# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

## Errors shown on the placeholder of a widget that couldn’t be created, or
## above the text field for describing a widget. Each has an optional heading
## that says what went wrong and a message that says what to do.

# Custom widgets are turned off in AI Controls. “AI controls” in the heading
# refers to the AI controls section of Settings.
widget-generation-error-blocked =
    .heading = Your AI controls block custom widgets
    .message = To create a widget, enable custom widgets in your settings.

# The account can’t be verified.
widget-generation-error-auth =
    .heading = Couldn’t confirm your account
    .message = Check your connection or sign in again.

# The widget service is unavailable or has no room for more requests, or the
# widget was made but couldn’t be added.
widget-generation-error-service =
    .heading = Something went wrong on our end
    .message = Try again in a few minutes.

# The account reached its daily limit.
widget-generation-error-budget =
    .message = Daily widget limit reached. Try again tomorrow.

# Too many widgets were requested in a short time.
widget-generation-error-rate-limit =
    .heading = Widget creation is temporarily paused
    .message = Try again in a few minutes.

# The network blocks the widget service. “VPN” is a virtual private network.
widget-generation-error-network =
    .heading = We’re having trouble connecting to the widget service
    .message = Check your network connection or turn off VPN.

# The device isn’t connected to the internet.
widget-generation-error-offline =
    .heading = Looks like you’re offline
    .message = Check your connection, then try again.

# The widget couldn’t be made from the AI’s response. Sending the same request
# again can work.
widget-generation-error-output =
    .heading = Couldn’t create this widget
    .message = Try again, or describe it a different way.

# The widget couldn’t be made from the prompt.
widget-generation-error-generation =
    .heading = Couldn’t create this widget
    .message = Try describing it a different way or adding more details about what it should show or do.

# The widget description is longer than the widget service accepts.
widget-generation-error-prompt-too-long =
    .heading = Your description is too long
    .message = Shorten it, then try again.

# The request needs more than a widget can do.
widget-generation-error-unsupported =
    .heading = A widget can’t handle that request
    .message = Try a different idea.

# The request goes against the acceptable use policy.
widget-generation-error-policy =
    .heading = We can’t help with this request
    .message = Try asking something else.

## Custom widgets in the Add-ons Manager (about:addons): the sidebar category,
## the list of widgets and the page for each widget.

addon-category-generatedwidget = Custom widgets
addon-category-generatedwidget-title =
    .title = Custom widgets
generatedwidget-heading = Manage your custom widgets
custom-widgets-empty-promo =
    .message = Just describe it and { -brand-product-name } builds it. Try a recipe scaler, a plant tracker, or anything else you can put into words.
custom-widgets-create-button = Create a widget
# Variables:
#   $date (Number) - When the widget was last updated, in milliseconds since the epoch.
custom-widgets-row-homepage = On homepage · Updated { DATETIME($date, month: "short", day: "numeric") }
# Variables:
#   $date (Number) - When the widget was last updated, in milliseconds since the epoch.
custom-widgets-row-sidebar = In sidebar · Updated { DATETIME($date, month: "short", day: "numeric") }
# Variables:
#   $date (Number) - When the widget was last updated, in milliseconds since the epoch.
custom-widgets-row-updated = Updated { DATETIME($date, month: "short", day: "numeric") }
custom-widgets-details-prompt-label = How you described this widget:
custom-widgets-details-created =
    .label = Created
custom-widgets-details-updated =
    .label = Last updated
# Shown next to the "Created" and "Last updated" labels.
# Variables:
#   $date (Number) - When the widget was created or last updated, in milliseconds since the epoch.
custom-widgets-details-date = { DATETIME($date, month: "short", day: "numeric", year: "numeric") }
custom-widgets-details-location =
    .label = Location
custom-widgets-details-location-homepage = On homepage
custom-widgets-details-location-sidebar = In sidebar
custom-widgets-details-delete = Delete widget
# Variables:
#   $name (String) - The widget's name.
custom-widgets-menu-button =
    .aria-label = More options for { $name }
custom-widgets-menu-delete = Delete
