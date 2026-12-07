/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

async function test(context, commands) {
  let rootUrl = "https://2019.jsconf.eu/";

  await commands.navigate(rootUrl);

  await commands.wait.byTime(10000);

  await commands.click.byLinkTextAndWait("Artists");
  await commands.wait.byTime(3000);

  await commands.click.byLinkTextAndWait("About");
  await commands.wait.byTime(3000);

  await commands.measure.start("pageload");
  await commands.click.byLinkTextAndWait("Artists");

  await commands.measure.stop();
}

module.exports = {
  test,
  owner: "Performance Team",
  name: "JSConf (warm)",
  description: "Measures time to load JSConf page (warm)",
};
