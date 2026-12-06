# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

## Edit card dialog

# A nickname is a name the user gives a saved card to tell it apart from their
# other cards, e.g. "Travel card".
autofill-card-nickname =
    .label = Card nickname (optional)
    .description = Shown with the card when you pick one

# Variables:
#   $max (number) - The most characters a nickname can have.
autofill-card-nickname-too-long =
    { $max ->
        [one] Use { $max } character or fewer
       *[other] Use { $max } characters or fewer
    }
