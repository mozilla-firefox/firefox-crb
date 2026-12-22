# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

### Security errors reported to the Web Console.

## Variables:
##   $source (String) - URL of the content that attempted the load.
##   $target (String) - URL of the content that was blocked.

security-check-load-uri-error = Security Error: Content at { $source } may not load or link to { $target }.
security-check-same-origin-error = Security Error: Content at { $source } may not load data from { $target }.
security-external-data-error = Security Error: Content at { $source } attempted to load { $target }, but may not load external data when being used as an image.

## Variables:
##   $className (String) - Name of the class of the object.
##   $origin (String) - Origin of the content that attempted to create the wrapper.

security-create-wrapper-denied = Permission denied to create wrapper for object of class { $className }
security-create-wrapper-denied-for-origin = Permission denied for <{ $origin }> to create wrapper for object of class { $className }

## Insecure password fields.

security-insecure-password-on-page = Password fields present on an insecure (http://) page. This is a security risk that allows user login credentials to be stolen.
security-insecure-password-form-action = Password fields present in a form with an insecure (http://) form action. This is a security risk that allows user login credentials to be stolen.
security-insecure-password-on-iframe = Password fields present on an insecure (http://) iframe. This is a security risk that allows user login credentials to be stolen.
