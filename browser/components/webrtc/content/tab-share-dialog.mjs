/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);

const args = window.arguments[0];
const picker = document.querySelector("screen-share-picker");
picker.host = args.host;
// The Windows UI has a tab strip for the source type, with tabs preselected.
if (AppConstants.platform == "win") {
  picker.sourceType = "tab";
}
picker.addEventListener("screen-share-picker:close", () => window.close());
