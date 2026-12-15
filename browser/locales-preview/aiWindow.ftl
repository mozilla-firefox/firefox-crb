# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

## Smart Page - A page generated from the content of the user's tabs

# The feature name. It stays here rather than in brandings.ftl until the Smart
# Page strings are exposed to localization.
-smart-page-brand-name =
    { $plural-form ->
        [true] Smart Pages
       *[false] Smart Page
    }

# Title given to a generated page when the model returns no title of its own and
# the user did not say what the page should focus on.
ai-tab-default-page-title = Generated page

# Shown in place of a generated page when it can't be displayed, for
# example because the user deleted it, the address is wrong, or it
# failed to load.
aitab-page-error-heading = This { -smart-page-brand-name } isn’t available
# Introduces the list of possible reasons the page can’t be displayed.
aitab-page-error-intro = Here’s what may have happened:
aitab-page-error-reason-deleted = <strong>The page was deleted.</strong> To create a new one, go to another tab in { -smart-window-brand-name } and ask in the sidebar.
aitab-page-error-reason-incorrect-link = <strong>The link is incorrect.</strong> Search for the page by name in the address bar.
aitab-page-error-reason-shared-link = <strong>The link was shared with you.</strong> { -smart-page-brand-name(plural-form: "true") } can’t be shared by link. Ask the sender for a PDF instead.

# Page context menu entry that builds a generated page from the current page.
main-context-menu-create-aitab =
    .label = Create { -smart-page-brand-name }
    .accesskey = C

# Tab context menu entry that builds a generated page from the tabs the menu
# was opened on.
tab-context-create-aitab =
    .label = Create { -smart-page-brand-name }

# Tab group menu entry that builds a generated page from the group's tabs.
tab-group-editor-action-create-aitab =
    .label = Create { -smart-page-brand-name }

# A rating cell in a generated table, for example "4.5 / 5". Both numbers
# arrive already formatted for the locale.
# Variables:
#   $value (String) - The item's rating.
#   $max (String) - The highest possible rating.
ai-tab-table-rating = { $value } / { $max }

## Smartbar command palette
## Slash commands shown in the smartbar when the user types "/".

# Comma separated list of keywords that start the research command, which
# researches a topic the user types after it. Follows the same rules as
# smartbar-command-watch-keywords, with "research" as the English keyword.
smartbar-command-research-keywords = research
smartbar-command-research-description = Compare options and get a report with sources

## Smart Page generated pages

# Shown above the title of a generated page that was created today.
aitab-created-today = Created today

# Shown above the title of a generated page created on an earlier date.
# Variables:
#   $date (number) - Timestamp of when the page was generated.
aitab-created-on = Created { DATETIME($date, month: "short", day: "numeric") }

# Button that re-fetches the sources a generated page was built from.
aitab-page-refresh-sources =
    .label = Refresh sources

# Replaces the refresh label while the sources are being re-fetched.
aitab-page-refreshing-sources =
    .label = Refreshing sources

# Icon-only button that deletes the generated page.
aitab-page-delete =
    .aria-label = Delete page
    .title = Delete page

aitab-page-delete-dialog-title = Delete this { -smart-page-brand-name }?
aitab-page-delete-dialog-message = This page will be permanently deleted. The sources used to create it won’t be affected.

aitab-page-delete-dialog-cancel =
    .label = Cancel

aitab-page-delete-dialog-confirm =
    .label = Delete

# Credit at the bottom of a generated page.
aitab-page-footer-brand = { -smart-window-brand-name }

smartwindow-aitab-creating = Creating your { -smart-page-brand-name }
smartwindow-aitab-updating = Updating your { -smart-page-brand-name }
smartwindow-aitab-creating-an-aitab-failed = Tried to create { -smart-page-brand-name }, but couldn’t
smartwindow-aitab-updating-an-aitab-failed =  Tried to update { -smart-page-brand-name }, but couldn’t

# "Open here" opens aitab url in the current tab
smartwindow-aitab-open-current =
    .label = Open here
# "Open in new tab" opens a new browser tab with the AITab url in it
smartwindow-aitab-open-new =
    .label = Open in new tab

# When the user asked for a Smart Page, this is displayed on the tab while
# the Smart Page is created.
smartwindow-aitab-creating-notification = Creating your page. We’ll let you know when it’s ready.
smartwindow-aitab-creating-notification-stop =
    .label = Stop
# Replaces the infobar above once the page has been created.
# Variables:
#   $title (String) - The title of the created page.
smartwindow-aitab-ready-notification = { $title } is ready
smartwindow-aitab-ready-notification-open-current =
    .label = Open in this tab
smartwindow-aitab-ready-notification-open-new =
    .label = Open in new tab
# Displayed on the tab when the Smart Page could not be created.
smartwindow-aitab-failed-notification =
    .heading = Something went wrong
    .message = Try again later
smartwindow-aitab-failed-notification-dismiss =
    .label = Dismiss

smartwindow-aitab-response-card-title = Your { -smart-page-brand-name } is ready
# Replaces the title above once the page has been deleted.
smartwindow-aitab-response-card-title-deleted = { -smart-page-brand-name } deleted
smartwindow-aitab-created-an-aitab = Created { -smart-page-brand-name }
smartwindow-aitab-updated-an-aitab = Updated { -smart-page-brand-name }
smartwindow-aitab-empty-chat-message = Want to make changes to your { -smart-page-brand-name }? Ask in the chat to add or remove content.

# Variables:
#   $tags (Number) - Number of sources used to create the AITab
smart-window-aitab-sources-count = { $tags ->
    [one] { $tags } source
   *[other] { $tags } sources
}

## "Pick up where you left off" cards for resuming browsing or chat journeys.
## A "journey" is a past browsing or chat session the user was in the middle
## of - for example, a set of tabs open toward some task, or an ongoing
## conversation - that the user can pick back up from where they left off.

# Variables:
#   $count (Number) - Number of tabs in the journey
aiwindow-resume-card-tab-count =
    { $count ->
        [one] { $count } tab
       *[other] { $count } tabs
    }
# Variables:
#   $text (String) - The journey title
aiwindow-resume-card-menu =
    .aria-label = More options for { $text }
aiwindow-resume-card-open-tabs = Open tabs
aiwindow-resume-card-snooze = Snooze until tomorrow
aiwindow-resume-card-dismiss-menu = Dismiss

## Resume section
## Toggles between showing a couple of "Pick up where you left off" resume
## cards and showing all of them.

aiwindow-resume-section-heading = Jump back in
# Variables:
#   $count (Number) - Total number of resume cards in the section
aiwindow-resume-section-show-more = Show more ({ $count })
# Variables:
#   $count (Number) - Total number of resume cards in the section
aiwindow-resume-section-show-less = Show less ({ $count })

# Shown in place of the cards when there are no journeys to suggest yet. A
# "journey" is a past browsing or chat session the user can pick back up
# from where they left off.
aiwindow-resume-section-empty-no-suggestions-heading = Nothing to suggest right now
aiwindow-resume-section-empty-no-suggestions-description = When there’s something to pick back up, you’ll see it here.
# Shown in place of the cards when the user has dismissed every suggestion.
aiwindow-resume-section-empty-all-dismissed-heading = All caught up
aiwindow-resume-section-empty-all-dismissed-description = That’s all the suggestions for now. Check back later for more.
aiwindow-resume-section-hide = Hide for now

## Clarifying question card
## A card the assistant shows to ask the user a question before it continues
## (for example, before starting a research report). The user picks one of the
## listed answers, types their own, or skips.

# Variables:
#   $current (Number) - The number of the question being shown, starting at 1
#   $total (Number) - How many questions there are in total
ai-clarifying-question-progress = Question { $current } of { $total }
# Badge on the answer the assistant suggests.
ai-clarifying-question-recommended = Recommended
# Text box where the user types their own answer instead of picking one.
ai-clarifying-question-custom-answer =
    .placeholder = Something else
    .aria-label = Something else
ai-clarifying-question-skip =
    .label = Skip
ai-clarifying-question-send =
    .label = Send
ai-clarifying-question-close =
    .title = Close questions

## Suggestions Bar
## Suggestions for the current page, shown under the address bar.

suggestions-bar =
    .aria-label = Suggestions bar

## Submenu in the toolbar context menu and View > Toolbars for always or never
## showing the Suggestions Bar, the row of suggested actions under the address
## bar.

suggestions-bar-visibility =
    .label = Suggestions Bar
    .accesskey = u
suggestions-bar-always-show =
    .label = Always Show
    .accesskey = A
suggestions-bar-never-show =
    .label = Never Show
    .accesskey = N
# The button at the end of the Suggestions Bar, the row of suggested actions
# under the address bar, that opens the bar’s menu. It shows only an icon.
suggestions-bar-options =
    .aria-label = Suggestions bar options
    .tooltiptext = Suggestions bar options
# Asks for the page’s suggestions again.
suggestions-bar-refresh =
    .label = Refresh suggestions
    .accesskey = f
suggestions-bar-hide =
    .label = Hide suggestions bar
    .accesskey = e
# Checked, the bar’s menu also shows experimental items for trying out its
# suggestions.
suggestions-bar-experimental =
    .label = Experimental items
    .accesskey = x

## Checkbox in Smart Window settings that always or never shows the
## Suggestions Bar, the row of suggested actions under the address bar.

suggestions-bar-setting =
    .label = Show suggestions bar
    .description = Suggest next steps for the page you’re on, under the address bar.

## The Suggestions submenu in the Smart Window sidebar’s menu, which sets where
## the suggested next steps for the current page show: in the Suggestions Bar
## under the address bar, in the sidebar’s conversation starters, or nowhere.

aiwindow-history-menu-suggestions = Suggestions
aiwindow-history-menu-suggestions-toolbar = Show in toolbar
aiwindow-history-menu-suggestions-sidebar = Show in sidebar
# Also leaves the sidebar without any conversation starters.
aiwindow-history-menu-suggestions-never = Never show

## Page actions that start a task watching the page for changes. Each
## -condition message fills in what the task's form watches for.
## Variables:
##   $price (String) - The page's price in the user's locale, like "$129"

suggestions-bar-watch-product =
    .label = Watch this product
    .tooltiptext = Create a task that checks this product for changes, like a lower price
suggestions-bar-watch-product-condition = The price drops
suggestions-bar-watch-price =
    .label = Watch for a drop below { $price }
    .tooltiptext = Create a task that checks this product for a lower price
suggestions-bar-watch-price-condition = The price drops below { $price }
suggestions-bar-watch-restock =
    .label = Tell me when it’s back
    .tooltiptext = Create a task that checks this product for when it’s back in stock
suggestions-bar-watch-restock-condition = It’s back in stock
suggestions-bar-watch-trip-price =
    .label = Watch for a drop below { $price }
    .tooltiptext = Create a task that checks this trip for a lower price or new dates
suggestions-bar-watch-trip-price-condition = The price drops below { $price } or new dates open
suggestions-bar-watch-stay =
    .label = Watch this stay
    .tooltiptext = Create a task that checks this place to stay for a lower price
suggestions-bar-watch-stay-condition = The price for these dates drops
suggestions-bar-watch-event =
    .label = Watch this event
    .tooltiptext = Create a task that checks this event for changes, like new dates or tickets
suggestions-bar-watch-event-condition = The dates, tickets or place change
suggestions-bar-watch-live =
    .label = Watch for updates
    .tooltiptext = Create a task that checks this story for new updates
suggestions-bar-watch-live-condition = There’s a new update
suggestions-bar-watch-profile =
    .label = Watch for new activity
    .tooltiptext = Create a task that checks this profile for new posts or projects
suggestions-bar-watch-profile-condition = They post or publish something new
# Variables:
#   $version (String) - The app's version as its page declares it, like "2.4.1"
suggestions-bar-watch-release =
    .label = Watch for a version after { $version }
    .tooltiptext = Create a task that checks this app for a new version
# Variables:
#   $version (String) - The app's version as its page declares it, like "2.4.1"
suggestions-bar-watch-release-condition = A version newer than { $version } is released

## Page actions that create a Smart Page.

# Variables:
#   $count (Number) - Number of open tabs about the same kind of thing, like
#   products or recipes, that the page compares, at least 2
suggestions-bar-compare =
    .label =
        { $count ->
           *[other] Compare { $count } similar tabs
        }
    .tooltiptext = Create a { -smart-page-brand-name } comparing your open tabs like this one
# Shown with exactly one other open tab like this one.
# Variables:
#   $name (String) - That tab's brand as its page declares it, like "Gazelle".
#   Otherwise the first word of the other product's name, like "Ultimate", or
#   its site, like "amazon.com".
suggestions-bar-compare-with =
    .label = Compare with { $name }
    .tooltiptext = Create a { -smart-page-brand-name } comparing this page with your { $name } tab
suggestions-bar-smart-page-recipe =
    .label = Make a recipe { -smart-page-brand-name }
    .tooltiptext = Create a { -smart-page-brand-name } from this recipe
suggestions-bar-smart-page-recipe-focus = A clear version of this recipe

## The one Smart Page a page's declared details make most useful. Each -focus
## message isn't shown on the button: it's sent to the assistant as what to
## make, and can show as the page's title.
## Variables:
##   $brand (String) - A product's brand
##   $count (Number) - How many steps or stops the page lists
##   $hours (Number) - How many hours it takes, rounded to the half hour, like
##     1.5 or 2, or 0 when it's under an hour and a half
##   $minutes (Number) - Minutes the recipe says it takes
##   $org (String) - Who is hiring, like "Mozilla"
##   $os (String) - This device's platform: macosx, win or linux
##   $servings (Number) - How many the recipe serves
##   $venue (String) - Where an event happens, like "Red Rocks"

suggestions-bar-smart-page-cook-along =
    .label =
        { $hours ->
            [0] Cook-along: ready in { $minutes } min
           *[other] Cook-along: ready in { $hours } hours
        }
    .tooltiptext = Create a { -smart-page-brand-name } that walks you through cooking this, step by step
suggestions-bar-smart-page-cook-along-focus =
    { $minutes ->
       *[other] A cook-along of this recipe, one step at a time with timers, ready in { $minutes } minutes
    }
suggestions-bar-smart-page-scale =
    .label = Halve or double: serves { $servings }
    .tooltiptext = Create a { -smart-page-brand-name } with this recipe for fewer or more people
suggestions-bar-smart-page-scale-focus =
    { $servings ->
       *[other] This recipe’s amounts for half and double its { $servings } servings
    }
suggestions-bar-smart-page-step-by-step =
    .label =
        { $count ->
           *[other] Step by step: { $count } steps
        }
    .tooltiptext = Create a { -smart-page-brand-name } with one step at a time
suggestions-bar-smart-page-step-by-step-focus =
    { $count ->
       *[other] The { $count } steps, one at a time, each with what to watch out for
    }
suggestions-bar-smart-page-day-by-day =
    .label =
        { $count ->
           *[other] Day by day: { $count } stops
        }
    .tooltiptext = Create a { -smart-page-brand-name } with this trip’s stops, day by day
suggestions-bar-smart-page-day-by-day-focus =
    { $count ->
       *[other] The trip’s { $count } stops, day by day, with what to see at each
    }
suggestions-bar-smart-page-packing-list =
    .label = Packing list for this trip
    .tooltiptext = Create a { -smart-page-brand-name } with what to pack
suggestions-bar-smart-page-packing-list-focus = A packing list for this trip’s activities and places
suggestions-bar-smart-page-night-out =
    .label = Plan your night at { $venue }
    .tooltiptext = Create a { -smart-page-brand-name } planning this event
suggestions-bar-smart-page-night-out-focus = A plan for the evening at { $venue }: when to arrive, food nearby and getting home
suggestions-bar-smart-page-day-out =
    .label = Plan your day at { $venue }
    .tooltiptext = Create a { -smart-page-brand-name } planning this event
suggestions-bar-smart-page-day-out-focus = A plan for the day at { $venue }: when to arrive, food nearby and getting home
suggestions-bar-smart-page-interview =
    .label = Interview prep for { $org }
    .tooltiptext = Create a { -smart-page-brand-name } to prepare for this job’s interview
suggestions-bar-smart-page-interview-focus = Interview preparation for this role at { $org }: likely questions and what to brush up on
suggestions-bar-smart-page-setup =
    .label =
        { $os ->
            [macosx] Setup steps for macOS
            [win] Setup steps for Windows
           *[other] Setup steps for Linux
        }
    .tooltiptext = Create a { -smart-page-brand-name } with setup steps for this device
suggestions-bar-smart-page-setup-focus =
    { $os ->
        [macosx] Steps to install and set this up on macOS
        [win] Steps to install and set this up on Windows
       *[other] Steps to install and set this up on Linux
    }
suggestions-bar-smart-page-spec-sheet-brand =
    .label = { $brand } spec sheet
    .tooltiptext = Create a { -smart-page-brand-name } with this product’s specs
suggestions-bar-smart-page-spec-sheet-brand-focus = A spec sheet for this { $brand } product, with what each spec means
suggestions-bar-smart-page-spec-sheet =
    .label = Spec sheet
    .tooltiptext = Create a { -smart-page-brand-name } with this product’s specs
suggestions-bar-smart-page-spec-sheet-focus = A spec sheet for this product, with what each spec means

## Page actions that move around the page or its history.

suggestions-bar-jump-recipe =
    .label = Jump to the recipe
    .tooltiptext = Scroll to the recipe
suggestions-bar-jump-steps =
    .label = Jump to the steps
    .tooltiptext = Scroll to the first step
suggestions-bar-back-to-results =
    .label = Back to results
    .tooltiptext = Go back to the search results this page came from
# Offered on a page that belongs to a journey, the pages someone browsed for
# one goal that Smart Window remembers, to reopen them and pick it up again.
# Variables:
#   $headline (String) - The journey's title as Smart Window's model wrote
#     it, like "Pick up your trip planning". It's shown as written, so the
#     translation should only contain the variable.
suggestions-bar-resume-journey =
    .tooltiptext = { $headline }

## Labels and tooltips for the Suggestions Bar's request button, which
## changes in place as the request state changes.

suggestions-bar-suggest =
    .label = Suggest next steps
    .tooltiptext = Ask { -smart-window-brand-name } what to do next on this page
suggestions-bar-suggest-loading =
    .label = Finding next steps…
suggestions-bar-suggest-error =
    .label = Couldn’t get suggestions, try again
    .tooltiptext = Ask { -smart-window-brand-name } again
suggestions-bar-suggest-empty =
    .label = No suggestions for this page
    .tooltiptext = Ask { -smart-window-brand-name } again
# Shown instead of suggestions on a page that might be private: its title or
# web address mentions something sensitive, like a health condition, money, a
# legal matter, politics or religion, or has personal details, like an email
# address or a phone or card number. Smart Window asks about such a page only
# when this is clicked.
suggestions-bar-suggest-sensitive =
    .label = Ask about this page when you’re ready
    .tooltiptext = This page might be private, so { -smart-window-brand-name } doesn’t look at it until you click
# The button is disabled while the service asks the browser to wait.
suggestions-bar-suggest-paused =
    .label = Suggestions paused for now
    .tooltiptext = { -smart-window-brand-name } will suggest next steps again soon

## Experimental items at the top of the toolbar menu for the Suggestions Bar,
## the row of suggested actions under the address bar, for trying out its
## suggestions and sharing what the assistant answered. They show only while
## its experimental features are on, and the ones that say where an action
## came from and copy it only when the menu opens on one of the bar’s buttons.

# Shown on an action the browser offers from what it already knows about the
# page, without sending the page anywhere.
suggestions-bar-menu-from-local =
    .label = Found on this device
# Shown on an action the assistant suggested after reading the page.
suggestions-bar-menu-from-model =
    .label = Suggested by { -smart-window-brand-name }
suggestions-bar-menu-copy-action =
    .label = Copy action details
    .accesskey = i
suggestions-bar-menu-auto-suggest =
    .label = Suggest on every page
    .accesskey = n
suggestions-bar-menu-local-actions =
    .label = Show actions found on this device
    .accesskey = h
# Unchecked, a suggested search opens its results in the current tab.
suggestions-bar-menu-search-in-tab =
    .label = Open searches in a new tab
    .accesskey = w
# Checked, a suggested question from the Suggestions Bar is asked in the
# sidebar’s current conversation, and picking it again scrolls back to it.
# Unchecked, each one starts a new conversation.
suggestions-bar-menu-continue-chat =
    .label = Continue the sidebar conversation
    .accesskey = s
# Checked, opening the sidebar beside the Suggestions Bar moves the bar’s
# suggested questions into the sidebar’s conversation starters. Unchecked, the
# bar keeps them and the sidebar shows them too.
suggestions-bar-menu-chats-to-sidebar =
    .label = Move chats to the sidebar
    .accesskey = v
# Prompt settings for the Suggestions Bar. Checkboxes use the untranslated
# placeholder name, such as {page_text}.
suggestions-bar-menu-prompt =
    .label = Prompt
    .accesskey = t
suggestions-bar-menu-copy-details =
    .label = Copy debugging details
    .accesskey = d

## Smart Window digest modal
## The dialog that holds the digest form.

smartwindow-digest-modal-create =
    .aria-label = Create a digest
smartwindow-digest-modal-edit =
    .aria-label = Edit digest
smartwindow-digest-modal-close =
    .aria-label = Close

## Smart Window confirmation card
## A card asking the user to confirm an action.

smartwindow-confirmation-cancel =
    .label = Cancel

## Smart Window digest delete confirmation
## The dialog asking the user to confirm deleting a digest.

smartwindow-digest-delete-modal =
    .aria-label = Delete this digest?
smartwindow-digest-delete-heading = Delete this digest?
smartwindow-digest-delete-message = This deletes the digest’s content, stops any scheduled updates, and removes it from your new tab page.
smartwindow-digest-delete-confirm =
    .label = Delete

## Smart Window digest delete button
## The trash button shown on hover of a digest's prompt. Its
## accessible name depends on whether the digest is suggested or enabled.
## Variables:
##   $text (String) - The label of the prompt, which is the digest's title, for example "Morning News"

# For a suggested digest. Dismisses the digest and removes its prompt right away.
aiwindow-digest-dismiss =
    .aria-label = Dismiss { $text }
# For an enabled digest. Asks for confirmation before deleting the digest.
aiwindow-digest-delete =
    .aria-label = Delete { $text }

## Smart Window digest prompt menu
## Opened by right-clicking a digest's prompt. An enabled digest offers
## Edit and Delete; a suggested digest offers Dismiss, which turns it off.

smartwindow-digest-prompt-menu-edit = Edit
smartwindow-digest-prompt-menu-dismiss = Dismiss
smartwindow-digest-prompt-menu-delete = Delete

## Smart Window digest toast
## Shown after the user creates a digest. Variables:
##   $title (String) - The digest's topic, for example "Nutrition research".

smartwindow-digest-toast-created-daily =
    .heading = Daily digest created for “{ $title }”
    .message = Find it on your new tab.
smartwindow-digest-toast-created-weekly =
    .heading = Weekly digest created for “{ $title }”
    .message = Find it on your new tab.
smartwindow-digest-toast-created =
    .heading = Digest created for “{ $title }”
    .message = Find it on your new tab.
smartwindow-digest-toast-view =
    .label = View digest

## Shown when creating, editing or deleting a digest fails.

smartwindow-digest-toast-error-create =
    .heading = Couldn’t create digest
    .message = Something went wrong. Try again.
smartwindow-digest-toast-error-edit =
    .heading = Couldn’t save changes
    .message = Something went wrong. Try again.
smartwindow-digest-toast-error-delete =
    .heading = Couldn’t delete digest
    .message = Something went wrong. Try again.

# Confirmation shown below the toolbar after the user saves changes to a digest.
confirmation-hint-digest-updated = Digest updated

## Smart Window digest form
## Used to create a digest, or edit an existing one. A digest is a summary
## about a topic that is refreshed on a schedule the user sets.

smartwindow-digest-form-create-heading = Create a digest
smartwindow-digest-form-edit-heading = Edit digest
smartwindow-digest-form-create-subheading = You’ll get a summary about this topic on a schedule you set.
smartwindow-digest-form-edit-subheading = Change how this digest is set up.
# Label above the digest's topic, which is generated and can't be edited
smartwindow-digest-form-topic-label = Topic
smartwindow-digest-form-description =
    .label = What to cover
    .placeholder = Describe what you want to follow and what kind of updates matter to you.
# Info button beside the digest's topic. Opens a popup explaining where the
# digest's topic came from.
smartwindow-digest-form-memory-tooltip-trigger =
    .aria-label = Where this topic came from
# Shown in the popup opened by the info button beside the digest's topic. The
# link opens Smart Window's memory settings.
smartwindow-digest-form-memory-tooltip = This topic is based on <a data-l10n-name="memories-link">your memories</a>
smartwindow-digest-form-sources =
    .label = Preferred sources
    .placeholder = Add a website
smartwindow-digest-form-frequency =
    .label = How often to update
smartwindow-digest-form-frequency-daily =
    .label = Daily
smartwindow-digest-form-frequency-weekly =
    .label = Weekly
# The digest only updates when the user asks for it
smartwindow-digest-form-frequency-on-demand =
    .label = On demand
# Shown beside the frequency dropdown when Weekly is selected
smartwindow-digest-form-day =
    .label = Day
smartwindow-digest-form-time =
    .label = Time
smartwindow-digest-form-length =
    .label = Digest length
smartwindow-digest-form-length-standard =
    .label = Standard
smartwindow-digest-form-length-short =
    .label = Short
smartwindow-digest-form-required-note = * Required
# Note shown at the bottom of the create form indicating required fields
# The asterisk (*) marks form fields that must be filled in.
smartwindow-digest-form-cancel =
    .label = Cancel
smartwindow-digest-form-create =
    .label = Create
smartwindow-digest-form-save =
    .label = Save changes
smartwindow-digest-form-error-description = Enter what you want this digest to cover.
smartwindow-digest-form-error-url = Enter a valid website address.
