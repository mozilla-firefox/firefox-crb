/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-button.mjs";
// eslint-disable-next-line import-x/no-unassigned-import
import "chrome://global/content/elements/moz-button-group.mjs";

const dialogArguments = window.arguments[0];
const cancelButton = document.querySelector(".aitab-delete-cancel");
const confirmButton = document.querySelector(".aitab-delete-confirm");

document.mozSubdialogReady = Promise.all([
  document.l10n.ready,
  cancelButton.updateComplete,
  confirmButton.updateComplete,
]);

// Cancel takes focus so that Enter does not delete the page. SubDialog can't
// tell that a key press opened the dialog, since it happened in the page, so
// the page says whether to show the focus ring.
document.subDialogSetDefaultFocus = () =>
  cancelButton.focus({ focusVisible: dialogArguments.focusVisible });

cancelButton.addEventListener("click", () => window.close());
confirmButton.addEventListener("click", () => {
  dialogArguments.confirmed = true;
  window.close();
});
