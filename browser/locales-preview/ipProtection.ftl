# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# Variables
#   $usageLeft (string) - The amount of data a user has left in a month (in GB)
#   $maxUsage (number) - The maximum amount of data a user can use in a month (in GB)
ipprotection-panel-bandwidth-usage =
  .heading = { $usageLeft } GB of { $maxUsage } GB left this month
  .message = Need more? Click to see how.

# Variables
#   $usageLeft (string) - The amount of data a user has left in a month (in MB)
#   $maxUsage (number) - The maximum amount of data a user can use in a month (in GB)
ipprotection-panel-bandwidth-usage-mb =
  .heading = { $usageLeft } MB of { $maxUsage } GB left this month
  .message = Need more? Click to see how.

# Alt text for the warning icon shown when the user is close to their monthly VPN data limit
ipprotection-panel-bandwidth-warning-icon =
  .alt = Getting close to your VPN limit

## Promo shown in the VPN section of settings to signed-out users who have
## never turned on the VPN.

# "This year" refers to 2027, the year in which promo participants get
# unlimited VPN data.
ipprotection-not-opted-in-new-users-promo =
  .heading = VPN data limits? Not this year.
# Variables
#   $startByDate (Date) - The last day users can get started with the VPN to join the promo
#   $endDate (Date) - The last day of unlimited VPN data for promo participants
ipprotection-not-opted-in-new-users-promo-message = Start by { DATETIME($startByDate, month: "long", day: "numeric") } and get unlimited VPN data through { DATETIME($endDate, month: "long", day: "numeric", year: "numeric") }. <a data-l10n-name="promo-learn-more">Learn more</a>

## Promo details shown to users enrolled in the promo in the signed in view in about:settings

ipprotection-promo-details-heading =
  .label = Unlimited VPN data
# "Turn it on" means "turn on the built-in VPN"
# Variables
#   $endDate (Date) - The last day of unlimited VPN data for promo participants
ipprotection-promo-details-description = Turn it on for public Wi-Fi or any site you’d rather not show your location to. Unlimited through { DATETIME($endDate, month: "short", day: "numeric", year: "numeric") }. <a data-l10n-name="promo-learn-more">Learn more</a>
