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

## Payment methods list in Settings
## These are used in place of the payment-moz-box-item messages for a card that
## has a nickname.
## Variables:
##   $label (string) - The nickname the user gave the card (for example: Travel card)
##   $cardNumber (string) - The card's obscured number, with its network when known as autofill-card-network-and-number puts them (for example: Visa •••• 2423)
##   $expDate (string) - The expiry date of the credit card (for example: 04/2027)
##   $securityCode (string) - The name of the card's security code, which depends
##     on the card network (for example: CVV)

payment-moz-box-item-with-label =
  .label = { $label }
  .description = { $cardNumber }

payment-moz-box-item-with-label-expiry =
  .label = { $label }
  .description = { $cardNumber } | { $expDate }

payment-moz-box-item-with-label-security-code =
  .label = { $label }
  .description = { $cardNumber } | { $securityCode } saved

payment-moz-box-item-with-label-expiry-security-code =
  .label = { $label }
  .description = { $cardNumber } | { $expDate } | { $securityCode } saved
