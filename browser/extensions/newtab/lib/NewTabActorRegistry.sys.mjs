/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { ActorManagerParent } from "resource://gre/modules/ActorManagerParent.sys.mjs";

/**
 * Fission-compatible JSWindowActor implementations.
 * Detailed documentation of these options is in dom/docs/ipc/jsactors.rst,
 * available at https://source.firefox.dev/docs/dom/ipc/jsactors.html
 */
const JSWINDOWACTORS = {
  MozNewTabRemoteRendererProtocol: {
    parent: {
      esModuleURI:
        "resource://newtab/lib/actors/MozNewTabRemoteRendererProtocolParent.sys.mjs",
    },
    includeParent: true,
    remoteTypes: ["parent", "privilegedabout"],
  },
};

export const NewTabActorRegistry = {
  init() {
    ActorManagerParent.addJSWindowActors(JSWINDOWACTORS);
  },

  uninit() {
    for (let [actorName] of Object.entries(JSWINDOWACTORS)) {
      try {
        ChromeUtils.unregisterWindowActor(actorName);
      } catch (e) {
        console.error(`Failed to unregister actor ${actorName}`, e);
      }
    }
  },
};
